import { useEffect, useState } from 'react';

export type DeviceType = 'mobile' | 'tablet' | 'desktop';
export type OrientationType = 'portrait' | 'landscape';

export interface ViewportProfile {
  deviceType: DeviceType;
  orientation: OrientationType;
  width: number;
  height: number;
  isTouch: boolean;
  isLowPerformance: boolean;
  hitRadiusMultiplier: number;
  defaultZoom: number;
  uiDensity: 'compact' | 'comfortable' | 'spacious';
}

export function detectDeviceProfile(width: number, height: number): ViewportProfile {
  const isTouch = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
  const orientation: OrientationType = height > width ? 'portrait' : 'landscape';

  let deviceType: DeviceType = 'desktop';
  if (width < 768) {
    deviceType = 'mobile';
  } else if (width < 1024 || (width < 1200 && isTouch)) {
    deviceType = 'tablet';
  }

  // Performance tier heuristic
  const isLowPerformance = deviceType === 'mobile' || (typeof navigator !== 'undefined' && Boolean(navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4));

  let hitRadiusMultiplier = 1.0;
  let defaultZoom = 1.0;
  let uiDensity: 'compact' | 'comfortable' | 'spacious' = 'comfortable';

  if (deviceType === 'mobile') {
    hitRadiusMultiplier = 1.8; // larger touch targets for fingers
    defaultZoom = orientation === 'portrait' ? 0.72 : 0.85;
    uiDensity = 'compact';
  } else if (deviceType === 'tablet') {
    hitRadiusMultiplier = 1.4;
    defaultZoom = 0.9;
    uiDensity = 'comfortable';
  } else {
    hitRadiusMultiplier = 1.0;
    defaultZoom = 1.0;
    uiDensity = 'spacious';
  }

  return {
    deviceType,
    orientation,
    width,
    height,
    isTouch,
    isLowPerformance,
    hitRadiusMultiplier,
    defaultZoom,
    uiDensity,
  };
}

export function useViewportSensor() {
  const [profile, setProfile] = useState<ViewportProfile>(() => {
    if (typeof window === 'undefined') {
      return detectDeviceProfile(1440, 900);
    }
    return detectDeviceProfile(window.innerWidth, window.innerHeight);
  });

  useEffect(() => {
    function handleResize() {
      setProfile(detectDeviceProfile(window.innerWidth, window.innerHeight));
    }
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
    };
  }, []);

  return profile;
}
