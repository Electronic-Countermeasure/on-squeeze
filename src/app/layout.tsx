import type { Metadata } from "next";
import { Gabarito, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";

// Arkham Intelligence's pair: Gabarito for prose, IBM Plex Mono for labels and numbers.
const sans = Gabarito({ variable: "--font-sans-face", subsets: ["latin"] });
const mono = IBM_Plex_Mono({ variable: "--font-mono-face", subsets: ["latin"], weight: ["400", "500", "600", "700"] });

export const metadata: Metadata = {
  // scripts/launch.sh probes for this exact string to tell our dashboard apart from
  // an unrelated server on the same port. Change both together or the Mac app will
  // decide the dashboard never started.
  title: "On Squeeze — crypto, equities & macro",
  description: "Daily crypto, equities and macro dashboard",
};

// Applies the stored theme before first paint so the page never flashes the wrong one.
const themeBootstrap = `
(function(){try{var t=localStorage.getItem('theme');
if(t!=='light'&&t!=='dark'){t=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';}
document.documentElement.setAttribute('data-theme',t);}catch(e){
document.documentElement.setAttribute('data-theme','dark');}})();
`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning className={`${sans.variable} ${mono.variable} h-full`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootstrap }} />
      </head>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
