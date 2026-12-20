import { beforeEach, describe, expect, it } from "vitest";
import { authErrorMessage, resumeAction, type CloudLink } from "../services/cloud";
import {
  GEMINI_STORAGE_KEY,
  WORKSPACE_STORAGE_KEY,
  loadCloudLink,
  loadGeminiConfig,
  saveCloudLink,
  saveGeminiConfig,
  saveWorkspace,
} from "../services/workspace-storage";

const USER = "user-1";
const link = (over: Partial<CloudLink> = {}): CloudLink => ({
  userId: USER,
  projectId: "p1",
  syncedAt: "2026-01-01T10:00:00.000Z",
  dirty: false,
  ...over,
});
const remote = (updated_at: string) => [{ id: "p1", title: "Paper", updated_at }];

describe("sign-in messages", () => {
  it("explains wrong credentials, unconfirmed email and existing accounts in German", () => {
    expect(authErrorMessage({ message: "Invalid login credentials" })).toBe(
      "E-Mail oder Passwort ist falsch.",
    );
    expect(authErrorMessage({ message: "Email not confirmed" })).toMatch(/bestätige zuerst/);
    expect(authErrorMessage({ message: "User already registered" })).toMatch(/bereits ein Konto/);
  });

  it("names the required password length and rate limits", () => {
    expect(authErrorMessage({ message: "Password should be at least 8 characters" })).toBe(
      "Das Passwort muss mindestens 8 Zeichen lang sein.",
    );
    expect(authErrorMessage({ message: "x", status: 429 })).toMatch(/Zu viele Versuche/);
    expect(authErrorMessage({ message: "something else" })).toBe(
      "Anmeldung fehlgeschlagen. Bitte versuche es erneut.",
    );
  });
});

describe("what happens to the local project after sign-in", () => {
  it("asks first when the local project belongs to no cloud project of this user", () => {
    expect(resumeAction(null, USER, remote("2026-01-01T10:00:00.000Z"))).toBe("offer");
    expect(resumeAction(link({ userId: "someone-else" }), USER, remote("2026-01-02T10:00:00.000Z"))).toBe(
      "offer",
    );
    expect(resumeAction(link(), USER, [])).toBe("offer");
  });

  it("loads the cloud copy only when it is newer and nothing local is unsaved", () => {
    expect(resumeAction(link(), USER, remote("2026-01-02T10:00:00.000Z"))).toBe("pull");
  });

  it("never overwrites unsaved local edits with the cloud copy", () => {
    expect(resumeAction(link({ dirty: true }), USER, remote("2026-01-02T10:00:00.000Z"))).toBe("push");
    expect(resumeAction(link(), USER, remote("2026-01-01T10:00:00.000Z"))).toBe("push");
  });

  it("remembers the linked cloud project across reloads and forgets it on sign-out", () => {
    localStorage.clear();
    saveCloudLink(link({ dirty: true }));
    expect(loadCloudLink()).toEqual(link({ dirty: true }));
    saveCloudLink(null);
    expect(loadCloudLink()).toBeNull();
  });
});

describe("Gemini key", () => {
  beforeEach(() => localStorage.clear());

  it("is kept in this browser across reloads and removed when cleared", () => {
    saveGeminiConfig("test-only-key", "test-model");
    expect(loadGeminiConfig()).toEqual({ apiKey: "test-only-key", model: "test-model" });
    saveGeminiConfig("", "test-model");
    expect(localStorage.getItem(GEMINI_STORAGE_KEY)).toBeNull();
    expect(loadGeminiConfig()).toEqual({ apiKey: "", model: "" });
  });

  it("is never part of the saved project, which is what goes to the cloud", () => {
    saveGeminiConfig("test-only-key", "test-model");
    saveWorkspace({ files: { "main.tex": "x" }, active: "main.tex", title: "T", messages: [], mode: "Co-Autor" });
    expect(localStorage.getItem(WORKSPACE_STORAGE_KEY)).not.toContain("test-only-key");
  });
});
