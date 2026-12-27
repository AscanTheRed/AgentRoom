import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");
const sidebar = read("src/components/agentroom/Sidebar.tsx");
const addDialog = read("src/components/agentroom/AddAgentToRoomDialog.tsx");
const deleteDialog = read("src/components/agentroom/DeleteAgentDialog.tsx");
const deletePicker = read("src/components/agentroom/DeleteAgentPickerDialog.tsx");
const removeDialog = read("src/components/agentroom/RemoveAgentFromRoomDialog.tsx");
const roomAgents = read("src/components/agentroom/RoomAgents.tsx");

describe("sidebar agent actions outside a room", () => {
  it("keeps both add controls on Create New Agent and uses one comfortable header delete action", () => {
    expect(sidebar).toContain("if (activeRoomId) setRoomAgentPickerOpen(true);\n    else shell.openAgentDialog();");
    expect(sidebar).toContain('aria-label={activeRoomId ? "Add agent to room" : "Add Agent"}');
    expect(sidebar).toContain('<Plus className="size-4" /> {activeRoomId ? "Add agent to room" : "Add Agent"}');
    expect(sidebar).toContain('aria-label="Delete agent"');
    expect(sidebar).toContain("disabled={agents.length === 0}");
    expect(sidebar).toContain("<DeleteAgentPickerDialog");
    expect(sidebar).toContain("flex size-9 shrink-0 items-center justify-center");
    expect(sidebar).not.toContain("<Trash2");
  });

  it("keeps saved-agent rows clean and still opens the editor from a row", () => {
    const start = sidebar.indexOf("{(activeRoomId ? [] : agents).map");
    const end = sidebar.indexOf('<button onClick={openAgentSection}', start);
    const rows = sidebar.slice(start, end);
    expect(rows).not.toContain("DeleteAgentDialog");
    expect(rows).not.toContain("Trash2");
    expect(rows).not.toContain('aria-label="Delete agent"');
    expect(rows).toContain("shell.openAgentDialog({ agent })");
  });

  it("asks which agent to delete and then uses the unchanged permanent-deletion confirmation", () => {
    expect(deletePicker).toContain("<DialogTitle>Delete agent</DialogTitle>");
    expect(deletePicker).toContain("Permanently delete one of your saved agents.");
    expect(deletePicker).toContain("This deletes the agent itself, not just its place in a room.");
    expect(deletePicker).toContain("<DeleteAgentDialog");
    expect(deletePicker).toContain("agentId={pick}");
    expect(deletePicker).toContain("disabled={!selected}");
    expect(deletePicker).not.toContain("deleteAgent");
    expect(deleteDialog).toContain("<AlertDialogTitle>Delete agent?</AlertDialogTitle>");
    expect(deleteDialog).toContain("Are you sure you want to delete this agent? If you delete it, you will have to reconfigure it from scratch.");
    expect(deleteDialog).toContain("<AlertDialogCancel");
    const trigger = deleteDialog.slice(deleteDialog.indexOf("<AlertDialogTrigger"), deleteDialog.indexOf("<AlertDialogContent"));
    expect(trigger).not.toContain("removal.mutate");
    expect(deleteDialog).toMatch(/<AlertDialogAction[\s\S]*?removal\.mutate\(\)/);
  });
});

describe("sidebar agent actions inside a room", () => {
  it("opens a picker of saved agents that are not participants yet", () => {
    expect(sidebar).toContain("<AddAgentToRoomDialog");
    expect(addDialog).toContain("<DialogTitle>Add agent to this room</DialogTitle>");
    expect(addDialog).toContain("const inRoom = new Set(members.map((m) => m.agent_id));");
    expect(addDialog).toContain("const available = agents.filter((a) => !inRoom.has(a.id));");
    expect(addDialog).toContain("add({ data: { roomId, agentId } })");
    expect(addDialog).toContain('queryClient.invalidateQueries({ queryKey: ["members", roomId] })');
    expect(addDialog).toContain('queryClient.invalidateQueries({ queryKey: ["rooms"] })');
  });

  it("keeps both picker empty states and makes creating an agent secondary", () => {
    expect(addDialog).toContain('agents.length === 0 ? "You have no agents yet." : "All of your agents are already in this room."');
    expect(addDialog).toContain("Create new agent");
    expect(addDialog).toContain("shell.openAgentDialog();");
    expect(addDialog).toContain("onOpenChange(false);");
  });

  it("shows the single room removal action only for permitted users with removable agents", () => {
    expect(sidebar).toContain("<RemoveAgentFromRoomAction");
    expect(removeDialog).toContain('m.kind !== "user"');
    expect(removeDialog).toContain("canRemoveMember(m, profile.id, isRoomOwner(room, profile.id))");
    expect(removeDialog).toContain("if (removable.length === 0) return null;");
    expect(removeDialog).toContain('aria-label="Remove agent from room"');
    expect(removeDialog).toContain("<Minus");
  });

  it("removes the selected participant from this room without deleting the saved agent", () => {
    expect(removeDialog).toContain("<DialogTitle>Remove agent from this room</DialogTitle>");
    expect(removeDialog).toContain("The agent stays saved in My Agents.");
    expect(removeDialog).toContain("remove({ data: { memberId } })");
    expect(removeDialog).toContain("removal.mutate(selected.id)");
    expect(removeDialog).toContain('queryClient.invalidateQueries({ queryKey: ["members", roomId] })');
    expect(removeDialog).toContain('queryClient.invalidateQueries({ queryKey: ["rooms"] })');
    expect(removeDialog).not.toContain("deleteAgent");
  });

  it("keeps room rows free of remove icons while preserving editing and drag ordering", () => {
    expect(roomAgents).not.toContain("UserMinus");
    expect(roomAgents).not.toContain("Remove from room");
    expect(roomAgents).not.toContain("removeMember");
    expect(roomAgents).toContain("setActivatorNodeRef");
    expect(roomAgents).toContain("reorderRoomAgents");
    expect(roomAgents).toContain("shell.openAgentDialog({ agent })");
    expect(roomAgents).toContain('filter((m) => m.kind !== "user")');
  });
});
