import { POPOVER_WIDTH, popoverPosition, popoverLayout } from "../shared/popover";
import { BrowserWindow, Tray, Screen } from 'electrobun/main';
/**
 * The menu bar icon's picture (scripts/artwork): an ear beside it while the Mac listens for a call
 * word, and the update badge, drawn for a light or dark menu bar. Dev builds keep their green glyph.
 */
export const trayIcon=(dev:boolean,ear:boolean,alert:null|'light'|'dark')=>`views://assets/tray-icon${dev?'-dev':''}${alert?`-update-${alert}`:''}${ear?'-ear':''}@2x.png`;
/** The native shell the menu-bar Popover renders inside. */
export function createNativePopover(options:{title:string;url:string;image:string;template:boolean;rpc:any}){
 const tray=new Tray({title:'',image:options.image,template:options.template,width:18,height:18});
 const popover=new BrowserWindow({title:options.title,url:options.url,frame:{width:380,height:520,x:0,y:0},titleBarStyle:'hidden',styleMask:{Resizable:false,Miniaturizable:false,Closable:false},transparent:true,hidden:true,activate:false,rpc:options.rpc});
 popover.setAlwaysOnTop(true);popover.setVisibleOnAllWorkspaces(true);return{tray,popover};
}
/**
 * The call panel's window, under the menu bar icon like the popover, but one that never takes the
 * keyboard or brings ToolBelt to the front: the person goes on with what they were doing.
 */
export function createCallPanel(options: { title: string; url: string; rpc: any }) {
 const panel = new BrowserWindow({ title: options.title, url: options.url, frame: { width: POPOVER_WIDTH, height: 120, x: 0, y: 0 }, titleBarStyle: 'hidden', styleMask: { NonactivatingPanel: true, Resizable: false, Miniaturizable: false, Closable: false }, transparent: true, hidden: true, activate: false, rpc: options.rpc });
 panel.setAlwaysOnTop(true); panel.setVisibleOnAllWorkspaces(true);
 return panel;
}
export function positionPopover(tray:Tray,width=380){return popoverPosition(tray.getBounds(),Screen.getPrimaryDisplay(),width)}

/** Resize the popover to its content without moving it from under the menu bar icon. */
export function layoutNativePopover(tray: Tray, popover: BrowserWindow, height: number) {
 const layout = popoverLayout(tray.getBounds(), Screen.getPrimaryDisplay(), height);
 popover.setFrame(layout.x, layout.y, layout.width, layout.height);
 return layout;
}
