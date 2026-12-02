import { useCallback, useEffect, useState } from 'react';

export type KoboRoute = '/' | '/tasks' | '/atelier';

function normalizeRoute(pathname: string): KoboRoute {
  if (pathname === '/atelier' || pathname.startsWith('/atelier/')) {
    return '/atelier';
  }
  if (pathname === '/tasks' || pathname.startsWith('/tasks/')) {
    return '/tasks';
  }
  return '/';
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
