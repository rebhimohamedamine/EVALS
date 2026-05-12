"use client";

import { useCallback, useEffect, useState } from "react";

import {
  createAnnotation,
  deleteAnnotation,
  fetchAnnotationConfig,
  fetchAnnotations,
  updateAnnotation,
} from "@/lib/api/annotations";
import {
  CreateRuntimeAnnotationInput,
  RuntimeAnnotation,
  RuntimeAnnotationConfig,
  RuntimeAnnotationType,
} from "@/types/annotations";

export function useAnnotations(params: {
  traceId: string;
  spanId?: string;
  type?: RuntimeAnnotationType;
  key?: string;
  user?: string;
}) {
  const { traceId, spanId, type, key, user } = params;
  const [annotations, setAnnotations] = useState<RuntimeAnnotation[]>([]);
  const [config, setConfig] = useState<RuntimeAnnotationConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [nextConfig, nextAnnotations] = await Promise.all([
        fetchAnnotationConfig(),
        fetchAnnotations({ traceId, spanId, type, key, user }),
      ]);
      setConfig(nextConfig);
      setAnnotations(nextAnnotations);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load annotations");
    } finally {
      setLoading(false);
    }
  }, [traceId, spanId, type, key, user]);

  useEffect(() => {
    void load();
  }, [load]);

  async function create(input: CreateRuntimeAnnotationInput) {
    const annotation = await createAnnotation(input);
    setAnnotations((current) => [annotation, ...current]);
    return annotation;
  }

  async function update(id: string, input: Partial<Omit<CreateRuntimeAnnotationInput, "trace_id">>) {
    const annotation = await updateAnnotation(id, input);
    setAnnotations((current) => current.map((item) => (item.id === id ? annotation : item)));
    return annotation;
  }

  async function remove(id: string) {
    await deleteAnnotation(id);
    setAnnotations((current) => current.filter((item) => item.id !== id));
  }

  return {
    annotations,
    config,
    loading,
    error,
    reload: load,
    create,
    update,
    remove,
  };
}
