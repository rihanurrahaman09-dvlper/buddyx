import { useEffect, useState } from "react";

export type DeviceKind = "mobile" | "tablet" | "desktop";

export type DeviceState = {
  kind: DeviceKind;
  isMobile: boolean;
  isTablet: boolean;
  isDesktop: boolean;
  isTouch: boolean;
};

function detectDeviceState(): DeviceState {
  if (typeof window === "undefined") {
    return {
      kind: "desktop",
      isMobile: false,
      isTablet: false,
      isDesktop: true,
      isTouch: false,
    };
  }
  const width = window.innerWidth;
  const coarsePointer = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const uaMobile = /Android|iPhone|iPod|IEMobile|Opera Mini/i.test(navigator.userAgent);
  const isMobile = width < 768 || (coarsePointer && width < 820) || (uaMobile && width < 900);
  const isTablet = !isMobile && width < 1024;
  const kind: DeviceKind = isMobile ? "mobile" : isTablet ? "tablet" : "desktop";
  return {
    kind,
    isMobile,
    isTablet,
    isDesktop: kind === "desktop",
    isTouch: coarsePointer || navigator.maxTouchPoints > 0,
  };
}

export function useDeviceMode(): DeviceState {
  const [device, setDevice] = useState<DeviceState>(detectDeviceState);

  useEffect(() => {
    const sync = () => {
      const next = detectDeviceState();
      document.documentElement.dataset.device = next.kind;
      setDevice(next);
    };
    sync();
    window.addEventListener("resize", sync, { passive: true });
    window.addEventListener("orientationchange", sync, { passive: true });
    return () => {
      window.removeEventListener("resize", sync);
      window.removeEventListener("orientationchange", sync);
    };
  }, []);

  return device;
}
