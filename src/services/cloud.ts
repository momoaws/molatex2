import type { AuthError } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import type { Message } from "./gemini";

export type ProjectData = {
  title: string;
  files: Record<string, string>;
  active: string;
  messages: Message[];
};
export type CloudProjectMeta = { id: string; title: string; updated_at: string };
export type CloudProject = ProjectData & { id: string; updated_at: string };
export type Profile = { display_name: string; avatar_url: string | null };
/** Which cloud project this browser's local copy belongs to, and whether it has unsaved edits. */
export type CloudLink = { userId: string; projectId: string; syncedAt: string; dirty: boolean };

const META = "id, title, updated_at";

function fail(action: string, error: { message: string }): Error {
  console.error(`${action}: ${error.message}`);
  return new Error(`${action} fehlgeschlagen. Bitte Verbindung prüfen und erneut versuchen.`);
}

function toFiles(value: unknown): Record<string, string> {
  const files: Record<string, string> = {};
  if (typeof value === "object" && value !== null && !Array.isArray(value))
    for (const [name, text] of Object.entries(value)) if (typeof text === "string") files[name] = text;
  return files;
}

function toMessages(value: unknown): Message[] {
  return Array.isArray(value)
    ? value.filter(
        (m): m is Message =>
          typeof m === "object" &&
          m !== null &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string",
      )
    : [];
}

export async function listProjects(): Promise<CloudProjectMeta[]> {
  const { data, error } = await supabase
    .from("projects")
    .select(META)
    .order("updated_at", { ascending: false })
    .order("id");
  if (error) throw fail("Projekte laden", error);
  return data;
}

export async function loadProject(id: string): Promise<CloudProject | null> {
  const { data, error } = await supabase.from("projects").select("*").eq("id", id).maybeSingle();
  if (error) throw fail("Projekt laden", error);
  if (!data) return null;
  const files = toFiles(data.files);
  if (!Object.keys(files).length) files["main.tex"] = "";
  const fallback = files["main.tex"] !== undefined ? "main.tex" : (Object.keys(files)[0] ?? "main.tex");
  return {
    id: data.id,
    title: data.title,
    updated_at: data.updated_at,
    files,
    active: files[data.active_file] !== undefined ? data.active_file : fallback,
    messages: toMessages(data.messages),
  };
}

const row = (project: ProjectData) => ({
  title: project.title.trim() || "Neues Projekt",
  files: project.files as Json & object,
  active_file: project.active,
  messages: project.messages as unknown as Json & object,
});

export async function createProject(project: ProjectData): Promise<CloudProjectMeta> {
  const { data, error } = await supabase.from("projects").insert(row(project)).select(META).single();
  if (error) throw fail("Projekt anlegen", error);
  return data;
}

/** Null when the project no longer exists (deleted on another device). */
export async function saveProject(id: string, project: ProjectData): Promise<CloudProjectMeta | null> {
  const { data, error } = await supabase
    .from("projects")
    .update(row(project))
    .eq("id", id)
    .select(META)
    .maybeSingle();
  if (error) throw fail("Speichern in der Cloud", error);
  return data;
}

export async function renameProject(id: string, title: string): Promise<void> {
  const { error } = await supabase
    .from("projects")
    .update({ title: title.trim() || "Neues Projekt" })
    .eq("id", id);
  if (error) throw fail("Umbenennen", error);
}

export async function deleteProject(id: string): Promise<void> {
  const { error } = await supabase.from("projects").delete().eq("id", id);
  if (error) throw fail("Löschen", error);
}

export async function getProfile(userId: string): Promise<Profile> {
  const { data, error } = await supabase
    .from("profiles")
    .select("display_name, avatar_url")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw fail("Profil laden", error);
  return data ?? { display_name: "", avatar_url: null };
}

export async function saveProfile(userId: string, profile: Profile): Promise<void> {
  const { error } = await supabase.from("profiles").upsert({
    id: userId,
    display_name: profile.display_name.trim().slice(0, 80),
    avatar_url: profile.avatar_url,
  });
  if (error) throw fail("Profil speichern", error);
}

/**
 * What to do with the local copy when a signed-in session starts:
 * - "offer": the local project belongs to no cloud project of this user, so ask.
 * - "pull": the cloud copy changed elsewhere and there are no local edits to lose.
 * - "push": keep the local copy and save it to its cloud project.
 */
export function resumeAction(
  link: CloudLink | null,
  userId: string,
  projects: CloudProjectMeta[],
): "offer" | "pull" | "push" {
  if (!link || link.userId !== userId) return "offer";
  const remote = projects.find((project) => project.id === link.projectId);
  if (!remote) return "offer";
  return !link.dirty && Date.parse(remote.updated_at) > Date.parse(link.syncedAt) ? "pull" : "push";
}

export function authErrorMessage(error: {
  message: string;
  code?: AuthError["code"];
  status?: number | undefined;
}): string {
  const text = `${error.code ?? ""} ${error.message}`.toLowerCase();
  if (text.includes("invalid login credentials") || text.includes("invalid_credentials"))
    return "E-Mail oder Passwort ist falsch.";
  if (text.includes("email not confirmed") || text.includes("email_not_confirmed"))
    return "Bitte bestätige zuerst deine E-Mail-Adresse über den Link in der Bestätigungs-Mail.";
  if (text.includes("already registered") || text.includes("user_already_exists"))
    return "Für diese E-Mail-Adresse gibt es bereits ein Konto. Bitte melde dich an.";
  const length = /at least (\d+) characters/.exec(text)?.[1];
  if (length) return `Das Passwort muss mindestens ${length} Zeichen lang sein.`;
  if (text.includes("weak_password") || text.includes("pwned") || text.includes("weak"))
    return "Dieses Passwort ist zu unsicher. Bitte wähle ein anderes.";
  if (error.status === 429 || text.includes("rate limit") || text.includes("too many"))
    return "Zu viele Versuche. Bitte warte einen Moment und versuche es erneut.";
  if (text.includes("validate email") || text.includes("invalid email") || text.includes("email_address_invalid"))
    return "Bitte gib eine gültige E-Mail-Adresse ein.";
  if (text.includes("signup") && text.includes("disabled"))
    return "Die Registrierung ist derzeit deaktiviert.";
  if (text.includes("failed to fetch") || text.includes("network"))
    return "Keine Verbindung zum Server. Bitte Internetverbindung prüfen.";
  return "Anmeldung fehlgeschlagen. Bitte versuche es erneut.";
}
