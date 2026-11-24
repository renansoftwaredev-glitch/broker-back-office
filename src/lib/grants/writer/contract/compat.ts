// Grant writer Phase 4 Task 26b (contract §10.2; ruling S3-f): a compile-time check that writer-packet/1 and Phase 3's WriterPacket agree. A
// drift fails `npm run typecheck`:
//  * every packet the schema accepts is a WriterPacket (a value type the schema allows and Phase 3 does not, or a field Phase 3 requires
//    that the schema lacks);
//  * each object has exactly the keys of its Phase 3 twin (a field either side adds, removes or renames), down every object and array;
//  * sync S3b: every WriterPacket is a packet the schema's input type allows (a value type Phase 3 sends and the schema does not), now
//    that Phase 3 has narrowed its views to what it sends (A9).
// Where Phase 3 types a field `unknown`, the walk stops there. Types only: nothing here runs.
import type { z } from "zod";
import type { WriterPacket } from "@/lib/grants/handoff/types";
import type { WriterPacketV1 } from "./packet-v1";

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Elem<T> = T extends readonly (infer E)[] ? Elem<E> : T;
// the object members of a field's type, arrays opened, nulls and primitives left out
type Objects<T> = Exclude<Elem<NonNullable<T>>, string | number | boolean | bigint | symbol>;
type KeysOf<T> = T extends unknown ? keyof T : never; // every member's keys
type At<T, K> = T extends unknown ? (K extends keyof T ? T[K] : never) : never;
/** The paths below `P` where A's and B's objects have different keys; never when they agree. */
type KeyDrift<A, B, P extends string> = unknown extends A ? never : unknown extends B ? never
  : [Objects<A>, Objects<B>] extends [never, never] ? never
  : Same<KeysOf<Objects<A>>, KeysOf<Objects<B>>> extends true
    ? { [K in KeysOf<Objects<A>> & string]: KeyDrift<At<Objects<A>, K>, At<Objects<B>, K>, `${P}.${K}`> }[KeysOf<Objects<A>> & string]
    : P;

type Parsed = z.output<typeof WriterPacketV1>;
export const _check = (p: Parsed) => p satisfies WriterPacket;
export const _keys: [KeyDrift<Parsed, WriterPacket, "packet">] extends [never] ? true : KeyDrift<Parsed, WriterPacket, "packet"> = true;
export const _sent = (p: WriterPacket) => p satisfies z.input<typeof WriterPacketV1>;
