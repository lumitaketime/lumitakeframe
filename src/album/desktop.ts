// What the Mac app adds (see desktop/preload.cjs); undefined in a browser.
export interface DesktopBridge {
 platform: string;
 /** Absolute path of a file the user chose or dropped, or '' when it has none. */
 pathFor(file: File): string;
 stat(paths: string[]): Promise<({size: number; modified: number} | null)[]>;
 onMenu(fn: (cmd: string) => void): () => void;
 flushed(): void;
 setLang(lang: string): void;
 /** The appearance chosen in the app ('auto', 'light' or 'dark'), for the window's own parts:
  *  title bar, scroll bars, menus. Missing in Mac apps older than 1.7. */
 setTheme?(theme: string): void;
}

export const desktop: DesktopBridge | undefined = typeof window === 'undefined' ? undefined : (window as unknown as {lumitakeDesktop?: DesktopBridge}).lumitakeDesktop;
/** The Mac app serves its pages on app://, in every window (the client display included). */
export const inApp = () => typeof location !== 'undefined' && location.protocol === 'app:';
/** Where the Mac app serves an original file by its absolute path. */
export const diskUrl = (path: string) => `${location.origin}/__original/${encodeURIComponent(path)}`;
