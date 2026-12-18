import {
  Body,
  Controller,
  Post,
  Req,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
  ServiceUnavailableException,
  Header,
} from "@nestjs/common";
import { fromNodeHeaders } from "better-auth/node";
import type { IncomingMessage } from "node:http";
import { randomBytes, createHash } from "node:crypto";
import { allowedAccount, handles, deliver, identity, pool, origin } from "./identity.js";

const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const denied = () => new ForbiddenException("Workspace access denied");
const invalid = () =>
  new BadRequestException("Invalid request or expired invitation");

@Controller("workspaces")
export class Workspaces {
  @Post()
  @Header("Cache-Control", "no-store")
  async execute(
    @Req() req: IncomingMessage,
    @Body() input: Record<string, unknown>,
  ) {
    if (!process.env.DATABASE_URL)
      throw new ServiceUnavailableException("Configure the API database first");
    if (req.headers.origin !== origin || req.headers["x-stratovex"] !== "1")
      throw denied();
    const session = await identity().api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    if (!session || !allowedAccount(session.user)) throw new UnauthorizedException();
    const { id: user, email } = session.user;
    const { action, id, target, role, name, token } = input ?? {};
    if (typeof action !== "string") throw invalid();
    if (action === "list") {
      const result = await pool.query(
        `SELECT w.id,w.name,w.personal,CASE WHEN owner_id=$1 THEN 'owner' ELSE m.role END AS role
 FROM workspace w LEFT JOIN membership m ON m.workspace_id=w.id AND m.user_id=$1
 WHERE owner_id=$1 OR m.user_id=$1 ORDER BY personal DESC,created_at`,
        [user],
      );
      return result.rows;
    }
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      if (action === "create" || action === "accept") {
        await db.query('SELECT id FROM "user" WHERE id=$1 FOR SHARE', [user]);
        if (
          (
            await db.query("SELECT 1 FROM closed_account WHERE actor=$1", [
              user,
            ])
          ).rowCount
        )
          throw denied();
      }
      let workspace = id;
      let link = "";
      let recipient = "";
      let subject =
        action !== "create" && typeof target === "string" ? target : null;
      if (action === "create") {
        if (typeof name !== "string" || !name.trim() || name.trim().length > 80)
          throw invalid();
        workspace = (
          await db.query(
            "INSERT INTO workspace(name,owner_id) VALUES($1,$2) RETURNING id",
            [name.trim(), user],
          )
        ).rows[0].id;
      }
      if (action === "accept") {
        if (typeof token !== "string" || token.length !== 43) throw invalid();
        workspace = (
          await db.query(
            "SELECT workspace_id FROM invitation WHERE digest=$1",
            [digest(token)],
          )
        ).rows[0]?.workspace_id;
      }
      if (
        typeof workspace !== "string" ||
        !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(workspace)
      )
        throw invalid();
      const w = (
        await db.query("SELECT * FROM workspace WHERE id=$1 FOR UPDATE", [
          workspace,
        ])
      ).rows[0];
      if (!w) throw denied();
      const owner = w.owner_id === user;
      const memberRole = async (person: string) =>
        (
          await db.query(
            "SELECT role FROM membership WHERE workspace_id=$1 AND user_id=$2",
            [workspace, person],
          )
        ).rows[0]?.role;
      const current = owner ? "owner" : await memberRole(user);
      const manager = owner || current === "admin";
      if (action === "accept") {
        const invite = (
          await db.query(
            "DELETE FROM invitation WHERE workspace_id=$1 AND digest=$2 AND email=$3 AND expires_at>now() RETURNING role,id",
            [workspace, digest(token as string), email.toLowerCase()],
          )
        ).rows[0];
        if (!invite || current) throw invalid();
        await db.query("INSERT INTO membership VALUES($1,$2,$3)", [
          workspace,
          user,
          invite.role,
        ]);
        subject = invite.id;
      } else if (action === "read") {
        if (!current) throw denied();
        const members = (
          await db.query(
            `SELECT u.id,u.email,COALESCE(m.role,'owner') role FROM "user" u LEFT JOIN membership m ON m.user_id=u.id AND m.workspace_id=$1 WHERE m.user_id IS NOT NULL OR u.id=$2`,
            [workspace, w.owner_id],
          )
        ).rows;
        const invitations = manager
          ? (
              await db.query(
                "SELECT id,email,role FROM invitation WHERE workspace_id=$1 AND expires_at>now()",
                [workspace],
              )
            ).rows
          : [];
        await db.query("COMMIT");
        return { members, invitations, role: current };
      } else if (action !== "create") {
        if (
          !manager ||
          w.personal ||
          typeof target !== "string" ||
          !target ||
          target.length > 254
        )
          throw denied();
        if (action === "invite" || action === "role") {
          if (role !== "viewer" && role !== "researcher" && role !== "admin")
            throw invalid();
          if (!owner && role === "admin") throw denied();
        }
        if (action === "invite") {
          recipient = target.trim().toLowerCase();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) throw invalid();
          const existing = await db.query(
            'SELECT id FROM "user" WHERE email=$1',
            [recipient],
          );
          const person = existing.rows[0]?.id;
          if (handles && (!person || !recipient.endsWith("@demo.invalid")))
            throw new BadRequestException("Ask your friend to create a username first.");
          if (person && (person === w.owner_id || (await memberRole(person))))
            throw invalid();
          await db.query(
            "DELETE FROM invitation WHERE workspace_id=$1 AND email=$2 AND expires_at<=now()",
            [workspace, recipient],
          );
          const secret = randomBytes(32).toString("base64url");
          const invite = await db.query(
            "INSERT INTO invitation(workspace_id,email,role,digest) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id",
            [workspace, recipient, role, digest(secret)],
          );
          if (!invite.rowCount) throw invalid();
          subject = invite.rows[0].id;
          link = origin + "/#Workspace?invite=" + secret;
          if (!handles) await deliver(recipient, link);
        } else if (action === "cancel") {
          if (
            !(
              await db.query(
                "DELETE FROM invitation WHERE workspace_id=$1 AND id::text=$2 AND ($3 OR role!='admin')",
                [workspace, target, owner],
              )
            ).rowCount
          )
            throw denied();
        } else {
          const previous = await memberRole(target);
          if (!previous || (!owner && previous === "admin")) throw denied();
          if (action === "transfer" && owner) {
            await db.query(
              "DELETE FROM membership WHERE workspace_id=$1 AND user_id=$2",
              [workspace, target],
            );
            await db.query("UPDATE workspace SET owner_id=$2 WHERE id=$1", [
              workspace,
              target,
            ]);
            await db.query("INSERT INTO membership VALUES($1,$2,'admin')", [
              workspace,
              user,
            ]);
          } else if (action === "remove") {
            await db.query(
              "DELETE FROM membership WHERE workspace_id=$1 AND user_id=$2",
              [workspace, target],
            );
          } else if (action === "role") {
            await db.query(
              "UPDATE membership SET role=$3 WHERE workspace_id=$1 AND user_id=$2",
              [workspace, target, role],
            );
          } else throw denied();
        }
      }
      await db.query(
        "INSERT INTO workspace_audit(workspace_id,actor,action,target) VALUES($1,$2,$3,$4)",
        [workspace, user, action, subject],
      );
      await db.query("COMMIT");
      return { id: workspace, link: handles && link ? link : undefined };
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }
}
