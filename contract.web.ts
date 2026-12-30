// The plugin's names on the page: its session side tab's token, which the address carries.
import { plugin } from "@earendil-works/pi-roam/v1/web";

const vmsWeb = plugin("jbcode.test-machines");

/** Test Machines as a tab of any session's area. */
export const MachinesPane = vmsWeb.sidePart<undefined>("pane");
