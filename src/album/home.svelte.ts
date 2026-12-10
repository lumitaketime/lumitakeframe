/** A request for the home screen from outside it: the Mac app's File › New Project. */
export const homeRequest = $state({action: '' as '' | 'new'});

/** The About sheet, opened from the home screen, the workspace's More menu or the Mac app's menu. */
export const aboutSheet = $state({open: false});
