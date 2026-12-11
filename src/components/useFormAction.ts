"use client";

import { useState, useTransition, type FormEvent } from "react";

type Result = { error?: string; ok?: boolean } | undefined;

/**
 * Envia um formulário para uma server action sem limpar os campos em caso de erro.
 */
export function useFormAction(
  action: (prev: Result, fd: FormData) => Promise<Result>,
  onSuccess?: (form: HTMLFormElement) => void,
) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    setError(null);
    start(async () => {
      const result = await action(undefined, fd);
      if (result?.error) setError(result.error);
      else if (result?.ok) onSuccess?.(form);
    });
  }
  return { onSubmit, pending, error };
}
