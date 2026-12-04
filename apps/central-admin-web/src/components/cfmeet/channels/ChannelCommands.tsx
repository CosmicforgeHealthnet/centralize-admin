"use client";

// Channel actions (verification decide/revoke, moderate, post takedown,
// report resolve). All five channel commands are R3 and TWO_PERSON. The
// governed request flow is shared with every CF Meet section
// (components/cfmeet/CfMeetCommands.tsx): propose, a different staff member
// approves in the approvals inbox, then the requester runs the same command
// once; nothing is ever resent automatically.

import CfMeetCommands, { type CfMeetCommandsProps } from "../CfMeetCommands";

export { CFMEET, commandCapabilityOf } from "../CfMeetCommands";

export interface ChannelCommandsProps extends Omit<CfMeetCommandsProps, "version"> {
  /** The record's current row version (the commands' expected_version). */
  version: number;
}

export default function ChannelCommands(props: ChannelCommandsProps) {
  return <CfMeetCommands {...props} />;
}
