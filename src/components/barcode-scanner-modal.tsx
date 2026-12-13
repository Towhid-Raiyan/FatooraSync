"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import type { IScannerControls } from "@zxing/browser";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/i18n/language-provider";

interface BarcodeScannerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDetected: (code: string) => void;
}

// zxing measures the video element once, when its scan loop starts, and sizes
// the capture canvas from those dimensions. Starting before the stream has
// metadata would lock that canvas at 0x0 and every frame would silently fail to
// decode, so wait for metadata first -- with a ceiling, so a stream that never
// produces a frame still ends up in the visible error path.
function waitForVideoMetadata(video: HTMLVideoElement): Promise<void> {
  if (video.readyState >= HTMLMediaElement.HAVE_METADATA && video.videoWidth > 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let timer = 0;
    const finish = () => {
      window.clearTimeout(timer);
      video.removeEventListener("loadedmetadata", finish);
      resolve();
    };
    timer = window.setTimeout(finish, 2000);
    video.addEventListener("loadedmetadata", finish);
  });
}

// Camera half of item 3's "both" barcode-scanning requirement -- the physical
// USB/Bluetooth scanner half needs no library, it just types into whatever
// input is focused (see the Enter-key handling in items-section.tsx and
// product-form-dialog.tsx). This modal is only for shops without a physical
// scanner plugged in.
export function BarcodeScannerModal({ open, onOpenChange, onDetected }: BarcodeScannerModalProps) {
  const { dict } = useLocale();
  const [error, setError] = useState<string | null>(null);

  // A failure from a previous attempt shouldn't greet the user on open.
  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const handleDetected = useCallback(
    (code: string) => {
      onDetected(code);
      onOpenChange(false);
    },
    [onDetected, onOpenChange]
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{dict.barcodeScanner.title}</DialogTitle>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        ) : (
          <>
            {/*
             * Unmounting the preview is what stops the camera; see the effect
             * cleanup in CameraPreview.
             */}
            <CameraPreview onDetected={handleDetected} onError={() => setError(dict.barcodeScanner.cameraError)} />
            <p className="text-center text-xs text-muted-fg">{dict.barcodeScanner.hint}</p>
          </>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {dict.a11y.close}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// This is its own component so its effect runs only after the <video> it owns
// has been committed. Radix mounts dialog content one commit after `open` flips
// (its Presence state machine dispatches MOUNT from a layout effect), so a
// scanner effect living in the modal and keyed on `open` runs while the video
// ref is still null. zxing treats a missing preview element as "make me one":
// it creates a detached 200x200 <video>, streams the camera into that, and the
// visible element keeps showing nothing but its black background, with no
// error to explain it.
function CameraPreview({ onDetected, onError }: { onDetected: (code: string) => void; onError: () => void }) {
  const { dict } = useLocale();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [needsTap, setNeedsTap] = useState(false);

  // Parents pass freshly created callbacks on every render; keeping them in
  // refs means a parent re-render can never restart the camera stream.
  const onDetectedRef = useRef(onDetected);
  const onErrorRef = useRef(onError);
  onDetectedRef.current = onDetected;
  onErrorRef.current = onError;

  // Resolves the wait below once a user gesture has unblocked play().
  const resumeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;
    let waitingForTap = false;
    let controls: IScannerControls | undefined;
    let stream: MediaStream | null = null;
    const reader = new BrowserMultiFormatReader();

    const startDecoding = async () => {
      let handled = false;
      try {
        const scanner = await reader.decodeFromVideoElement(video, (result) => {
          if (cancelled || handled || !result) return;
          handled = true;
          onDetectedRef.current(result.getText());
        });
        // The preview may have unmounted while the first frame was pending;
        // stop the loop rather than leaving it running on a dead element.
        if (cancelled) {
          scanner.stop();
          return;
        }
        controls = scanner;
      } catch {
        if (!cancelled) onErrorRef.current();
      }
    };

    const start = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Camera API is unavailable");
        }
        const media = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        });
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;

        // iOS only autoplays a camera inline while it is muted; without this
        // the play() below is rejected and the preview stays black.
        video.muted = true;
        video.srcObject = media;
        await waitForVideoMetadata(video);
        if (cancelled) return;
        // No dimensions after the metadata wait means the track is not actually
        // delivering frames. Fail visibly instead of letting zxing build a 0x0
        // capture canvas that can never decode anything.
        if (video.videoWidth === 0) {
          throw new Error("Camera produced no frames");
        }

        try {
          await video.play();
        } catch {
          // Low Power Mode and strict autoplay policies reject play() until a
          // real tap retries it, so ask for one instead of leaving a black box
          // that looks like a dead camera.
          if (cancelled) return;
          waitingForTap = true;
          setNeedsTap(true);
          await new Promise<void>((resolve) => {
            resumeRef.current = resolve;
          });
          resumeRef.current = null;
          waitingForTap = false;
          if (cancelled) return;
        }

        await startDecoding();
      } catch {
        if (!cancelled) onErrorRef.current();
      }
    };

    // WebKit has a long-standing bug where a live camera stream sometimes never
    // paints even though the track itself stays healthy. Re-attaching the
    // stream once is the documented workaround, and it is a no-op when frames
    // are already flowing.
    const recoverTimer = window.setTimeout(() => {
      if (cancelled || !stream || waitingForTap) return;
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0) return;
      video.srcObject = null;
      window.setTimeout(() => {
        if (cancelled || !stream) return;
        video.srcObject = stream;
        void video.play().catch(() => {});
      }, 0);
    }, 1500);

    void start();

    return () => {
      cancelled = true;
      window.clearTimeout(recoverTimer);
      resumeRef.current?.();
      resumeRef.current = null;
      controls?.stop();
      stream?.getTracks().forEach((track) => track.stop());
      if (video.srcObject) video.srcObject = null;
    };
  }, []);

  const handleTapToStart = async () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = true;
    try {
      await video.play();
    } catch {
      return; // Still blocked -- leave the prompt up.
    }
    setNeedsTap(false);
    resumeRef.current?.();
  };

  return (
    <div className="relative">
      <video
        ref={videoRef}
        className="aspect-video w-full rounded-lg bg-black object-cover"
        autoPlay
        muted
        playsInline
      />
      {needsTap && (
        <button
          type="button"
          onClick={handleTapToStart}
          className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/70 px-4 text-center text-sm font-medium text-white"
        >
          {dict.barcodeScanner.tapToStart}
        </button>
      )}
    </div>
  );
}
