import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  createProject,
  deleteProject,
  getProfile,
  listProjects,
  loadProject,
  renameProject,
  resumeAction,
  saveProfile,
  saveProject,
  type CloudProjectMeta,
  type Profile,
  type ProjectData,
} from "@/services/cloud";
import { starterFiles } from "@/services/starter";
import { loadCloudLink, saveCloudLink } from "@/services/workspace-storage";

export type CloudStatus = "local" | "saving" | "saved" | "error";
const SAVE_DELAY = 1500;

const same = (a: ProjectData | null, b: ProjectData) =>
  a !== null &&
  a.files === b.files &&
  a.messages === b.messages &&
  a.title === b.title &&
  a.active === b.active;

const message = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

/**
 * Keeps the open project in sync with the signed-in user's cloud projects. Guests never touch it:
 * without a user the status stays "local" and the workspace keeps using the browser's storage.
 * `apply` must put exactly the given objects into the workspace state, so a freshly loaded
 * project is recognised as already saved.
 */
export function useCloud(options: {
  user: User | null;
  data: ProjectData;
  apply: (project: ProjectData) => void;
}) {
  const { user, data, apply } = options;
  const [projects, setProjects] = useState<CloudProjectMeta[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [status, setStatus] = useState<CloudStatus>("local");
  const [offer, setOffer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [profile, setProfile] = useState<Profile>({ display_name: "", avatar_url: null });

  const dataRef = useRef(data);
  dataRef.current = data;
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const userRef = useRef(user);
  userRef.current = user;
  const idRef = useRef<string | null>(null);
  const synced = useRef<ProjectData | null>(null);
  const timer = useRef<number | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const link = useCallback((id: string | null, syncedAt = "", dirty = false) => {
    idRef.current = id;
    setProjectId(id);
    const current = userRef.current;
    saveCloudLink(id && current ? { userId: current.id, projectId: id, syncedAt, dirty } : null);
    if (!id) {
      synced.current = null;
      setStatus("local");
    }
  }, []);

  const touch = (meta: CloudProjectMeta) =>
    setProjects((list) => [meta, ...list.filter((project) => project.id !== meta.id)]);

  /** Writes the current state to its cloud project; calls are queued so saves never overlap. */
  const push = useCallback((): Promise<void> => {
    queue.current = queue.current.then(async () => {
      const id = idRef.current;
      const snapshot = dataRef.current;
      if (!id || !userRef.current || same(synced.current, snapshot)) return;
      try {
        const meta = await saveProject(id, snapshot);
        if (idRef.current !== id) return;
        if (!meta) {
          link(null);
          setProjects((list) => list.filter((project) => project.id !== id));
          toast.warning("Dieses Cloud-Projekt wurde gelöscht. Dein Stand bleibt lokal erhalten.");
          return;
        }
        synced.current = snapshot;
        touch(meta);
        const clean = same(snapshot, dataRef.current);
        saveCloudLink({
          userId: userRef.current.id,
          projectId: id,
          syncedAt: meta.updated_at,
          dirty: !clean,
        });
        if (clean) setStatus("saved");
      } catch (error) {
        setStatus("error");
        toast.error(message(error, "Speichern in der Cloud fehlgeschlagen."));
      }
    });
    return queue.current;
  }, [link]);

  const flush = useCallback(async () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    await push();
  }, [push]);

  // Session start (sign-in or page reload): load the list and decide what the local copy is.
  const userId = user?.id ?? null;
  useEffect(() => {
    if (!userId) {
      idRef.current = null;
      synced.current = null;
      setProjectId(null);
      setProjects([]);
      setOffer(false);
      setStatus("local");
      setProfile({ display_name: "", avatar_url: null });
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [list, own] = await Promise.all([listProjects(), getProfile(userId)]);
        if (cancelled) return;
        setProjects(list);
        setProfile(own);
        const saved = loadCloudLink();
        const action = resumeAction(saved, userId, list);
        if (action === "offer" || !saved) {
          saveCloudLink(null);
          setOffer(true);
          return;
        }
        if (action === "pull") {
          const project = await loadProject(saved.projectId);
          if (cancelled) return;
          if (project) {
            const next = {
              title: project.title,
              files: project.files,
              active: project.active,
              messages: project.messages,
            };
            synced.current = next;
            applyRef.current(next);
            link(project.id, project.updated_at);
            setStatus("saved");
            return;
          }
        }
        // "push": the effect below saves the local copy once the project id is set.
        idRef.current = saved.projectId;
        setProjectId(saved.projectId);
      } catch (error) {
        if (!cancelled) {
          setStatus("error");
          toast.error(message(error, "Cloud-Projekte konnten nicht geladen werden."));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, link]);

  // Auto-save 1.5 s after the last change.
  useEffect(() => {
    if (!userId || !projectId) return;
    const snapshot = dataRef.current;
    if (same(synced.current, snapshot)) return;
    setStatus("saving");
    const saved = loadCloudLink();
    if (saved && !saved.dirty) saveCloudLink({ ...saved, dirty: true });
    timer.current = window.setTimeout(() => {
      timer.current = null;
      void push();
    }, SAVE_DELAY);
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, [data.files, data.title, data.active, data.messages, projectId, userId, push]);

  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast.error(message(error, fallback));
    } finally {
      setBusy(false);
    }
  };

  const open = (id: string) =>
    run(async () => {
      await flush();
      const project = await loadProject(id);
      if (!project) {
        setProjects((list) => list.filter((item) => item.id !== id));
        throw new Error("Dieses Projekt existiert nicht mehr.");
      }
      const next = {
        title: project.title,
        files: project.files,
        active: project.active,
        messages: project.messages,
      };
      synced.current = next;
      applyRef.current(next);
      link(project.id, project.updated_at);
      setStatus("saved");
      setOffer(false);
    }, "Projekt konnte nicht geöffnet werden.");

  const adopt = (project: ProjectData, replace: boolean) =>
    run(async () => {
      await flush();
      const meta = await createProject(project);
      synced.current = project;
      if (replace) applyRef.current(project);
      touch(meta);
      link(meta.id, meta.updated_at);
      setStatus("saved");
      setOffer(false);
    }, "Projekt konnte nicht angelegt werden.");

  return {
    status: user && projectId ? status : ("local" as CloudStatus),
    projects,
    projectId,
    offer,
    busy,
    profile,
    /** Saves the project that is open right now as a new cloud project. */
    saveCurrent: () => adopt(dataRef.current, false),
    /** Starts an empty example project in the cloud and opens it. */
    create: () =>
      adopt(
        { title: "Neues Projekt", files: { ...starterFiles }, active: "main.tex", messages: [] },
        true,
      ),
    /** Offers to save the project that was just put into the workspace (after a ZIP import). */
    saveCurrentSoon: async () => setOffer(true),
    open,
    dismissOffer: () => setOffer(false),
    /** Stops syncing the open project (after saving pending edits); its content stays local. */
    detach: async () => {
      await flush();
      link(null);
    },
    rename: (id: string, title: string) =>
      run(async () => {
        await renameProject(id, title);
        setProjects((list) =>
          list.map((project) =>
            project.id === id ? { ...project, title: title.trim() || "Neues Projekt" } : project,
          ),
        );
      }, "Umbenennen fehlgeschlagen."),
    remove: (id: string) =>
      run(async () => {
        if (id === idRef.current) {
          if (timer.current !== null) window.clearTimeout(timer.current);
          await queue.current;
          link(null);
        }
        await deleteProject(id);
        setProjects((list) => list.filter((project) => project.id !== id));
        toast.success("Projekt gelöscht");
      }, "Löschen fehlgeschlagen."),
    updateProfile: (next: Profile) =>
      run(async () => {
        if (!userRef.current) return;
        await saveProfile(userRef.current.id, next);
        setProfile({ ...next, display_name: next.display_name.trim().slice(0, 80) });
        toast.success("Profil gespeichert");
      }, "Profil konnte nicht gespeichert werden."),
    signOut: () =>
      run(async () => {
        await flush();
        saveCloudLink(null);
        await supabase.auth.signOut();
        toast.success("Abgemeldet. Das geöffnete Projekt bleibt lokal in diesem Browser.");
      }, "Abmelden fehlgeschlagen."),
  };
}
