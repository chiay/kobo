import { useCallback, useEffect, useState } from 'react';

export type KoboRoute = '/' | '/atelier';

function normalizeRoute(pathname: string): KoboRoute {
  return pathname.startsWith('/atelier') ? '/atelier' : '/';
}

export function usePathnameRoute(initialPath?: KoboRoute) {
  const [route, setRoute] = useState<KoboRoute>(() => {
    if (initialPath) {
      if (typeof window !== 'undefined' && window.location.pathname !== initialPath) {
        window.history.replaceState({}, '', initialPath);
      }
      return initialPath;
    }
    return typeof window !== 'undefined' ? normalizeRoute(window.location.pathname) : '/';
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      setRoute(normalizeRoute(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((next: KoboRoute) => {
    if (typeof window !== 'undefined' && window.location.pathname !== next) {
      window.history.pushState({}, '', next);
    }
    setRoute(next);
  }, []);

  return { route, navigate };
}
