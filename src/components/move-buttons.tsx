import { Button } from "@/components/ui/button";
import { moveButtonId } from "@/components/use-reorder";

// Up and down buttons for one item of an ordered list: a keyboard and pointer way to reorder, no dragging needed.
export function MoveButtons({
  prefix, id, name, index, count, onMove,
}: {
  prefix: string; id: number; name: string; index: number; count: number; onMove: (index: number, by: -1 | 1) => void;
}) {
  return (
    <div className="flex gap-1">
      <Button id={moveButtonId(prefix, id, "up")} type="button" variant="outline" size="sm" disabled={index === 0} aria-label={`Move ${name} up`} onClick={() => onMove(index, -1)}>
        Up
      </Button>
      <Button id={moveButtonId(prefix, id, "down")} type="button" variant="outline" size="sm" disabled={index === count - 1} aria-label={`Move ${name} down`} onClick={() => onMove(index, 1)}>
        Down
      </Button>
    </div>
  );
}
