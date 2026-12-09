"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import type {
  EviAgentStep,
  EviChatMessage,
  EviCurrentUIContext,
  EviNavLink,
} from "@/types/evi";

type EviUiMessage = EviChatMessage & {
  id: string;
  nav_links?: EviNavLink[];
  mode?: "llm" | "heuristic";
  model?: string;
  steps?: EviAgentStep[];
  /** True while this assistant message's content is still streaming in. */
  streaming?: boolean;
};

type EviPanelState = {
  open: boolean;
  conversationId: string | null;
  messages: EviUiMessage[];
  draftSeed: string | null;
  loading: boolean;
  error: string | null;
  uiContext: EviCurrentUIContext | null;
};

type EviContextValue = {
  state: EviPanelState;
  setUiContext: (context: EviCurrentUIContext | null) => void;
  openEvi: (opts?: { seedMessage?: string }) => void;
  closeEvi: () => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  appendMessages: (messages: EviUiMessage[]) => void;
  setConversationId: (id: string) => void;
  clearDraftSeed: () => void;
  resetConversation: () => void;
  beginAssistantStream: (id: string) => void;
  appendStreamDelta: (id: string, delta: string) => void;
  finalizeMessage: (id: string, patch: Partial<EviUiMessage>) => void;
  removeMessageIfEmpty: (id: string) => void;
};

const EviReactContext = createContext<EviContextValue | null>(null);

const initialState: EviPanelState = {
  open: false,
  conversationId: null,
  messages: [],
  draftSeed: null,
  loading: false,
  error: null,
  uiContext: null,
};

export function EviProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<EviPanelState>(initialState);

  // Stable setters — EviContextBridge puts setUiContext in an effect dep list.
  // Recreating the whole context value on every state change (old [state]
  // useMemo) made that effect re-fire → setState → new value → infinite loop,
  // which hung soft navigations into Diagnostics (and any Bridge page).
  const setUiContext = useCallback((uiContext: EviCurrentUIContext | null) => {
    setState((prev) =>
      prev.uiContext === uiContext ? prev : { ...prev, uiContext },
    );
  }, []);

  const openEvi = useCallback((opts?: { seedMessage?: string }) => {
    setState((prev) => ({
      ...prev,
      open: true,
      draftSeed: opts?.seedMessage ?? prev.draftSeed,
      error: null,
    }));
  }, []);

  const closeEvi = useCallback(() => {
    setState((prev) => ({ ...prev, open: false, draftSeed: null }));
  }, []);

  const setLoading = useCallback((loading: boolean) => {
    setState((prev) => (prev.loading === loading ? prev : { ...prev, loading }));
  }, []);

  const setError = useCallback((error: string | null) => {
    setState((prev) => (prev.error === error ? prev : { ...prev, error }));
  }, []);

  const appendMessages = useCallback((messages: EviUiMessage[]) => {
    setState((prev) => ({
      ...prev,
      messages: [...prev.messages, ...messages],
    }));
  }, []);

  const setConversationId = useCallback((conversationId: string) => {
    setState((prev) =>
      prev.conversationId === conversationId
        ? prev
        : { ...prev, conversationId },
    );
  }, []);

  const clearDraftSeed = useCallback(() => {
    setState((prev) =>
      prev.draftSeed === null ? prev : { ...prev, draftSeed: null },
    );
  }, []);

  const resetConversation = useCallback(() => {
    setState((prev) => ({
      ...prev,
      conversationId: null,
      messages: [],
      error: null,
      draftSeed: null,
    }));
  }, []);

  const beginAssistantStream = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      messages: [
        ...prev.messages,
        {
          id,
          role: "assistant",
          content: "",
          created_at: new Date().toISOString(),
          streaming: true,
        },
      ],
    }));
  }, []);

  const appendStreamDelta = useCallback((id: string, delta: string) => {
    setState((prev) => ({
      ...prev,
      messages: prev.messages.map((message) =>
        message.id === id
          ? { ...message, content: message.content + delta }
          : message,
      ),
    }));
  }, []);

  const finalizeMessage = useCallback(
    (id: string, patch: Partial<EviUiMessage>) => {
      setState((prev) => ({
        ...prev,
        messages: prev.messages.map((message) =>
          message.id === id
            ? { ...message, ...patch, streaming: false }
            : message,
        ),
      }));
    },
    [],
  );

  const removeMessageIfEmpty = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      messages: prev.messages.filter(
        (message) => !(message.id === id && message.content.trim() === ""),
      ),
    }));
  }, []);

  const value = useMemo<EviContextValue>(
    () => ({
      state,
      setUiContext,
      openEvi,
      closeEvi,
      setLoading,
      setError,
      appendMessages,
      setConversationId,
      clearDraftSeed,
      resetConversation,
      beginAssistantStream,
      appendStreamDelta,
      finalizeMessage,
      removeMessageIfEmpty,
    }),
    [
      state,
      setUiContext,
      openEvi,
      closeEvi,
      setLoading,
      setError,
      appendMessages,
      setConversationId,
      clearDraftSeed,
      resetConversation,
      beginAssistantStream,
      appendStreamDelta,
      finalizeMessage,
      removeMessageIfEmpty,
    ],
  );

  return (
    <EviReactContext.Provider value={value}>{children}</EviReactContext.Provider>
  );
}

export function useEvi() {
  const ctx = useContext(EviReactContext);
  if (!ctx) {
    throw new Error("useEvi must be used within EviProvider");
  }
  return ctx;
}

export function useOptionalEvi() {
  return useContext(EviReactContext);
}

export type { EviUiMessage };
