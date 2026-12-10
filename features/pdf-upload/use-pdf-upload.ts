"use client";

import * as React from "react";

import { useToast } from "@/components/ui/toast";
import { postPdfUpload } from "@/services/post-pdf-upload";
import { rememberSource, saveActiveSource } from "@/utils/active-source";
import type { PdfUploadState } from "@/types/pdf-upload";

import { validatePdf } from "./validate-pdf";

const clearFileInput = (input: HTMLInputElement | null) => {
  if (input) input.value = "";
};

export const usePdfUpload = () => {
  const { toast } = useToast();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = React.useState(false);
  const [state, setState] = React.useState<PdfUploadState>({ status: "idle" });

  const uploadFile = React.useCallback(async (file: File) => {
    const validationError = validatePdf(file);
    if (validationError) {
      setState({ status: "error", message: validationError });
      toast({ title: "Upload failed", description: validationError, variant: "destructive" });
      return;
    }

    setState({ status: "uploading", fileName: file.name });

    try {
      const result = await postPdfUpload(file);

      if (result.type === "network_error") {
        setState({ status: "error", message: result.message });
        toast({ title: "Upload failed", description: result.message, variant: "destructive" });
        return;
      }

      if (result.type === "http_error") {
        const message =
          result.detail ??
          `Something went wrong (${result.status}). Please try again.`;
        setState({ status: "error", message });
        toast({ title: "Upload failed", description: message, variant: "destructive" });
        return;
      }

      setState({
        status: "success",
        fileName: file.name,
        detail:
          result.detail ?? "Your PDF was uploaded and processed successfully.",
        sourceId: result.sourceId,
      });
      toast({
        title: "Document uploaded",
        description: `"${file.name}" is ready to chat with.`,
        variant: "success",
      });

      if (result.sourceId) {
        rememberSource({
          sourceId: result.sourceId,
          label: file.name,
          kind: "pdf",
          updatedAt: Date.now(),
        });
        saveActiveSource(result.sourceId, file.name);
      }
    } finally {
      clearFileInput(inputRef.current);
    }
  }, [toast]);

  const openFilePicker = React.useCallback(() => {
    inputRef.current?.click();
  }, []);

  const onInputChange = React.useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) void uploadFile(file);
    },
    [uploadFile]
  );

  const onDrop = React.useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragActive(false);
      const file = e.dataTransfer.files?.[0];
      if (file) void uploadFile(file);
    },
    [uploadFile]
  );

  const onDragOver = React.useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }, []);

  const onDragEnter = React.useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(true);
  }, []);

  const onDragLeave = React.useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const next = e.relatedTarget as Node | null;
    if (next && e.currentTarget.contains(next)) return;
    setDragActive(false);
  }, []);

  const busy = state.status === "uploading";

  return {
    state,
    dragActive,
    busy,
    inputRef,
    openFilePicker,
    uploadFile,
    onInputChange,
    dropHandlers: {
      onDrop,
      onDragOver,
      onDragEnter,
      onDragLeave,
    },
  };
};
