// Small file helpers shared by the home screen and the exporters, kept apart so the home
// screen loads without the export code.

/** Saves a blob through the browser's download. */
export function download(blob: Blob, name: string) {
 const url = URL.createObjectURL(blob), a = document.createElement('a');
 a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
 setTimeout(() => URL.revokeObjectURL(url), 60000);
}
/** True where the browser can write straight into a folder the user picks (Chrome and Edge). */
export const canPickFolder = () => typeof (window as unknown as {showDirectoryPicker?: unknown}).showDirectoryPicker === 'function';
