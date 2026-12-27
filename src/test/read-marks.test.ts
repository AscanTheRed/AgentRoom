import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(resolve(process.cwd(), "drizzle/migrations/0028_private_room_read_marks.sql"), "utf8");

describe("room reading times are private", () => {
  it("keeps read marks in a table no browser role can reach", () => {
    expect(sql).toMatch(/REVOKE ALL ON public\.room_read_marks FROM PUBLIC, anon, authenticated/);
    expect(sql).toMatch(/ALTER TABLE public\.room_read_marks ENABLE ROW LEVEL SECURITY/);
    expect(sql).not.toMatch(/GRANT[^;]*ON public\.room_read_marks TO (anon|authenticated)/);
    expect(sql).not.toMatch(/CREATE POLICY[^;]*room_read_marks/);
  });

  it("never leaves a reading time in the column other members can read", () => {
    expect(sql).toMatch(/UPDATE public\.room_members SET last_read_at = created_at/);
    expect(sql).toMatch(/NEW\.last_read_at := NEW\.created_at/);
    expect(sql).toMatch(/BEFORE INSERT ON public\.room_members/);
    expect(sql).toMatch(/BEFORE UPDATE OF last_read_at ON public\.room_members/);
  });

  it("counts unread messages only for the caller's own memberships", () => {
    const fn = sql.slice(sql.indexOf("FUNCTION public.room_unread_counts()"));
    expect(fn).toMatch(/WHERE rm\.user_id = \(select auth\.uid\(\)\)/);
    expect(fn).toMatch(/REVOKE ALL ON FUNCTION public\.room_unread_counts\(\) FROM PUBLIC, anon/);
  });
});
