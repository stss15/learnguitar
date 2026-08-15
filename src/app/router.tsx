import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type PropsWithChildren,
} from 'react';

interface RouterContextValue {
  pathname: string;
  navigate: (to: string, options?: { replace?: boolean }) => void;
}

const RouterContext = createContext<RouterContextValue | undefined>(undefined);

function readHashPath(): string {
  const value = window.location.hash.slice(1);
  return value.startsWith('/') ? value : '/today';
}

export function HashRouter({ children }: PropsWithChildren) {
  const [pathname, setPathname] = useState(readHashPath);

  useEffect(() => {
    const handleHashChange = () => setPathname(readHashPath());
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const navigate = useCallback((to: string, options?: { replace?: boolean }) => {
    const path = to.startsWith('/') ? to : `/${to}`;
    if (options?.replace) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${path}`);
      setPathname(path);
    } else if (readHashPath() === path) {
      setPathname(path);
    } else {
      window.location.hash = path;
    }
  }, []);

  const value = useMemo(() => ({ pathname, navigate }), [navigate, pathname]);
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

function useRouter() {
  const value = useContext(RouterContext);
  if (!value) throw new Error('Navigation must be used inside Fretline’s HashRouter.');
  return value;
}

export function useLocation() {
  const { pathname } = useRouter();
  return { pathname };
}

export function useNavigate() {
  return useRouter().navigate;
}

export interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  to: string;
}

export function Link({ children, onClick, target, to, ...props }: LinkProps) {
  const navigate = useNavigate();
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || target === '_blank') return;
    event.preventDefault();
    navigate(to);
  };
  return <a {...props} href={`#${to}`} onClick={handleClick} target={target}>{children}</a>;
}

export interface NavLinkProps extends Omit<LinkProps, 'className'> {
  className?: string | ((state: { isActive: boolean }) => string);
  end?: boolean;
}

export function NavLink({ className, end = false, to, ...props }: NavLinkProps) {
  const { pathname } = useLocation();
  const isActive = end ? pathname === to : pathname === to || pathname.startsWith(`${to}/`);
  const resolvedClassName = typeof className === 'function' ? className({ isActive }) : className;
  return <Link {...props} aria-current={isActive ? 'page' : undefined} className={resolvedClassName} to={to} />;
}
