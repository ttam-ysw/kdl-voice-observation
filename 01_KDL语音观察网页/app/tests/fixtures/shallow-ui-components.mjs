// These Node component-logic tests deliberately mount the real page setup with
// render:null. They never render or verify native UI, focus or motion. Keep the
// new public SFC barrel inert at this existing shallow boundary only; real UI
// behavior is covered by the actual Chrome primitive/dialog/Nuxt journeys.
// Business modules, stores, protocols and service imports remain untouched.
export const shallowUiComponentsUrl = import.meta.url;
const control = name => Object.freeze({ name: 'Shallow' + name, render: () => null });
export const KdlButton=control('KdlButton'), KdlIconButton=control('KdlIconButton'), KdlBackButton=control('KdlBackButton'), KdlMessageButton=control('KdlMessageButton'), KdlBadge=control('KdlBadge'), KdlGoButton=control('KdlGoButton');
export const KdlField=control('KdlField'), KdlInput=control('KdlInput'), KdlTextarea=control('KdlTextarea'), KdlNativeSelect=control('KdlNativeSelect'), KdlChoice=control('KdlChoice'), KdlTaskTabs=control('KdlTaskTabs');
export const KdlPageHeader=control('KdlPageHeader'), KdlActionBar=control('KdlActionBar'), KdlScrollRegion=control('KdlScrollRegion'), KdlPageFrame=control('KdlPageFrame'), KdlStatus=control('KdlStatus'), KdlNotice=control('KdlNotice');
export const KdlEmptyState=control('KdlEmptyState'), KdlProgress=control('KdlProgress'), KdlInfoCard=control('KdlInfoCard'), KdlRecordRow=control('KdlRecordRow');
export const KdlDialog=control('KdlDialog'), KdlConfirmDialog=control('KdlConfirmDialog'), KdlPopover=control('KdlPopover'), KdlDialogHost=control('KdlDialogHost'), KdlLink=control('KdlLink');
// Preserve this real helper if a tested page imports it from the public barrel.
export { clearKdlPress } from '../../frontend-pilot/src/ui/motion/press.ts';
