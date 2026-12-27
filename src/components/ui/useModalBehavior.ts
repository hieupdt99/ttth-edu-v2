"use client";

import { useEffect, useRef } from "react";

let openModalCount = 0;
let savedBodyOverflow = "";

/**
 * Shared modal behavior hook:
 * - Reference-counted body scroll lock (safe for nested modals)
 * - Closes on Escape key when not disabled
 */
export function useModalBehavior(
  open: boolean,
  onClose: () => void,
  disabled = false,
) {
  const onCloseRef = useRef(onClose);
  const disabledRef = useRef(disabled);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    disabledRef.current = disabled;
  }, [disabled]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;

    if (openModalCount === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    openModalCount += 1;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (disabledRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      onCloseRef.current();
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0) {
        document.body.style.overflow = savedBodyOverflow;
        savedBodyOverflow = "";
      }
    };
  }, [open]);
}
