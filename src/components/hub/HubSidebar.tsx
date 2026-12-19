import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronDown, Menu, X, Layers, Wrench, MonitorPlay } from 'lucide-react';
import { HUB_NAV_ITEMS, type HubViewId } from '@/lib/hubNav';

interface Props {
  active: HubViewId;
  onSelect: (id: HubViewId) => void;
  enabledViews?: Partial<Record<HubViewId, boolean>>;
  maintenanceViews?: Partial<Record<HubViewId, boolean>>;
}

const STORAGE_KEY = 'snoopy.hubSidebar.collapsed';

const HubSidebar = ({ active, onSelect, enabledViews = {}, maintenanceViews = {} }: Props) => {
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem(STORAGE_KEY) === '1'; } catch { return false; }
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, collapsed ? '1' : '0'); } catch { /* ignore */ }
  }, [collapsed]);

  // Keep the Tools section expanded while its page is active.
  useEffect(() => {
    if (active === 'screen-share') setToolsOpen(true);
  }, [active]);

  // Close mobile drawer whenever the active view changes
  useEffect(() => { setMobileOpen(false); }, [active]);

  useEffect(() => {
    const handleTourStep = (event: Event) => {
      const detail = (event as CustomEvent<{ step: number }>).detail;
      if (detail.step === 1 && window.matchMedia("(max-width: 767px)").matches) {
        setMobileOpen(true);
      }
    };

    window.addEventListener("tog:tour-step", handleTourStep);
    return () => window.removeEventListener("tog:tour-step", handleTourStep);
  }, []);

  const width = collapsed ? 'md:w-16' : 'md:w-56';

  const NavList = ({ isCollapsed }: { isCollapsed: boolean }) => {
    const renderNavItem = (it: (typeof HUB_NAV_ITEMS)[number]) => {
      const Icon = it.icon;
      const isActive = active === it.id;
      return (
        <button
          key={it.id}
          onClick={() => onSelect(it.id)}
          title={it.label}
          data-tour-target={`hub-${it.id}`}
          className={`group relative flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all duration-200
            ${isActive
              ? 'bg-primary/15 text-primary border border-primary/30 shadow-[0_0_18px_hsl(var(--glow-primary)/0.25)]'
              : 'text-muted-foreground hover:text-foreground hover:bg-secondary/40 border border-transparent'
            }`}
        >
          <Icon className="w-4 h-4 shrink-0" />
          <span
            className={`font-medium whitespace-nowrap overflow-hidden transition-all duration-300
              ${isCollapsed ? 'md:opacity-0 md:w-0' : 'opacity-100 w-auto'}`}
          >
            {it.label}{maintenanceViews[it.id] ? ' · Maintenance' : ''}
          </span>
        </button>
      );
    };

    return (
      <nav className="flex flex-col gap-1">
        {HUB_NAV_ITEMS
          .filter(it => it.id !== 'settings' && it.id !== 'screen-share' && enabledViews[it.id] !== false)
          .map(renderNavItem)}

        <div className="flex flex-col gap-1">
          <button
            type="button"
            onClick={() => setToolsOpen(open => !open)}
            title="Tools"
            aria-expanded={toolsOpen}
            data-tour-target="hub-tools"
            className={`group relative flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all duration-200 border
              ${active === 'screen-share'
                ? 'bg-primary/15 text-primary border-primary/30'
                : 'text-muted-foreground hover:text-foreground hover:bg-secondary/40 border-transparent'
              }`}
          >
            <Wrench className="w-4 h-4 shrink-0" />
            <span className={`font-medium whitespace-nowrap overflow-hidden transition-all duration-300 ${isCollapsed ? 'md:opacity-0 md:w-0' : 'opacity-100 w-auto'}`}>
              Tools
            </span>
            <ChevronDown className={`ml-auto h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${toolsOpen ? 'rotate-180' : ''} ${isCollapsed ? 'md:hidden' : ''}`} />
          </button>

          {toolsOpen && (
            <button
              type="button"
              onClick={() => onSelect('screen-share')}
              title="Screen Share"
              data-tour-target="hub-screen-share"
              className={`ml-1 flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-sm transition-all duration-200
                ${active === 'screen-share'
                  ? 'bg-primary/15 text-primary border-primary/30 shadow-[0_0_18px_hsl(var(--glow-primary)/0.2)]'
                  : 'border-transparent text-muted-foreground hover:bg-secondary/40 hover:text-foreground'
                }`}
            >
              <MonitorPlay className="w-4 h-4 shrink-0" />
              <span className={`font-medium whitespace-nowrap overflow-hidden transition-all duration-300 ${isCollapsed ? 'md:opacity-0 md:w-0' : 'opacity-100 w-auto'}`}>
                Screen Share
              </span>
            </button>
          )}
        </div>

        {HUB_NAV_ITEMS
          .filter(it => it.id === 'settings' && enabledViews[it.id] !== false)
          .map(renderNavItem)}
      </nav>
    );
  };

  return (
    <>
      {/* Mobile top bar trigger */}
      <div className="md:hidden flex items-center justify-between px-3 py-2">
        <button
          onClick={() => setMobileOpen(true)}
          className="glass-card !p-2.5"
          title="Open menu"
          aria-label="Open menu"
        >
          <Menu className="w-4 h-4 text-primary" />
        </button>
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-primary" />
          <span className="text-sm font-semibold glow-text">TOG's Web</span>
        </div>
        <div className="w-9" />
      </div>

      {/* Desktop sidebar */}
      <aside
        data-tour-target="main-navigation"
        className={`hidden md:flex ${width} shrink-0 transition-all duration-300 ease-out
          flex-col gap-2 p-2 border-r border-border/40 bg-card/30 backdrop-blur-xl`}
      >
        <div className={`flex items-center ${collapsed ? 'justify-center' : 'justify-between'} px-1 py-1`}>
          {!collapsed && (
            <div className="flex items-center gap-2 overflow-hidden">
              <Layers className="w-4 h-4 text-primary shrink-0" />
              <span className="text-sm font-semibold truncate">TOG's Web</span>
            </div>
          )}
          <button
            onClick={() => setCollapsed(c => !c)}
            className="p-2 rounded-lg hover:bg-secondary/60 text-muted-foreground hover:text-foreground transition-colors"
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <ChevronLeft className={`w-4 h-4 transition-transform duration-300 ${collapsed ? 'rotate-180' : ''}`} />
          </button>
        </div>

        <div className="mt-2">
          <NavList isCollapsed={collapsed} />
        </div>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="md:hidden fixed inset-0 z-50">
          <div
            className="absolute inset-0 bg-background/70 backdrop-blur-sm animate-fade-in"
            onClick={() => setMobileOpen(false)}
          />
          <aside
            className="absolute left-0 top-0 bottom-0 w-64 p-3 flex flex-col gap-3
              border-r border-border/40 bg-card/70 backdrop-blur-xl animate-slide-in-right"
            style={{ animation: 'fade-in .2s ease-out' }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-primary" />
                <span className="text-sm font-semibold">TOG's Web</span>
              </div>
              <button
                onClick={() => setMobileOpen(false)}
                className="p-2 rounded-lg hover:bg-secondary/60 text-muted-foreground"
                aria-label="Close menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <NavList isCollapsed={false} />
          </aside>
        </div>
      )}
    </>
  );
};

export default HubSidebar;
