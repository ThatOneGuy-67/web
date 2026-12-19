import { useEffect } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, useSearchParams } from "react-router-dom";
import Index from "./pages/Index";
import Settings from "./pages/Settings";
import NotFound from "./pages/NotFound";
import Admin from "./pages/Admin";
import Account from "./pages/Account";
import ShortLinks, { ShortLinkRedirect } from "./pages/ShortLinks";
import ScreenShare from "./pages/ScreenShare";
import WebsiteTour from "./components/WebsiteTour";
import { startVisitorTracking } from "./lib/visitorTracker";
import SiteBanGate from "./components/SiteBanGate";

const queryClient = new QueryClient();

const RootRoute = () => {
  const [searchParams] = useSearchParams();

  if (searchParams.has("go")) return <ShortLinkRedirect />;
  return <Index />;
};


const App = () => {
  useEffect(() => {
    const stopTracking = startVisitorTracking();

    return () => {
      stopTracking();
    };
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />

        <BrowserRouter basename={import.meta.env.BASE_URL}>
          <WebsiteTour />
          <SiteBanGate>
            <Routes>
              <Route path="/" element={<RootRoute />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/admin" element={<Admin />} />
              <Route path="/account" element={<Account />} />
              <Route path="/links" element={<ShortLinks />} />
              <Route path="/screenshare" element={<ScreenShare mode="phone" />} />
              <Route path="/go/:code" element={<ShortLinkRedirect />} />

              {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
              <Route path="*" element={<NotFound />} />
            </Routes>
          </SiteBanGate>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
};

export default App;
