// The Blackboard on phones: a tall bottom sheet around the same Blackboard the desktop side panel shows.
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Blackboard } from "../Blackboard";

export function MobileBlackboardSheet({ roomId, open, onOpenChange }: { roomId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="h-[85dvh] rounded-t-2xl p-0 [&>button]:hidden overflow-hidden md:hidden">
        <SheetTitle className="sr-only">Blackboard</SheetTitle>
        <SheetDescription className="sr-only">Pinned notes shared by everyone in the room.</SheetDescription>
        <Blackboard roomId={roomId} onClose={() => onOpenChange(false)} />
      </SheetContent>
    </Sheet>
  );
}
