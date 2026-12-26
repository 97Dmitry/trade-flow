import { randomBytes, randomUUID } from 'node:crypto';
import { AppDataSource } from '../../data-source';
import { UnitOfWork } from '../../core';
import { LedgerService } from '../../ledger';
import { PasswordService } from '../../user';
import type { EntityManager } from 'typeorm';

export async function provision(
  m: EntityManager,
  ledger: LedgerService,
  id: string,
  hash: string,
  role: string,
  name: string,
) {
  const email = `${role}-${id}@example.invalid`;
  const [{ id: actorId }] = await m.query<{ id: string }[]>(
    `INSERT INTO users(email_normalized,password_hash,display_name) VALUES($1,$2,$3) RETURNING id`,
    [email, hash, name],
  );
  const [{ id: orgId }] = await m.query<{ id: string }[]>(
    `INSERT INTO organizations(name) VALUES($1) RETURNING id`,
    [`${name} · ${id.slice(0, 8)}`],
  );
  await m.query(`INSERT INTO memberships(user_id,org_id,role) VALUES($1,$2,'OWNER')`, [
    actorId,
    orgId,
  ]);
  await ledger.createWalletWithAccounts(m, orgId, 'RUB');
  if (role !== 'seller') {
    const { transactionId } = await ledger.credit(m, orgId, id, '15000000');
    await m.query(
      `INSERT INTO audit_log(org_id,action,entity_type,entity_id,changes)
      VALUES($1,'DEMO_CREDIT','journal_transaction',$2,'{"amountMinor":"15000000"}')`,
      [orgId, transactionId],
    );
  }
  return { role, email, orgId, actorId };
}

export async function round(id: string = randomUUID()) {
  const password = randomBytes(15).toString('base64url');
  const hash = await new PasswordService().hash(password);
  const ledger = new LedgerService();
  await AppDataSource.initialize();
  try {
    const result = await new UnitOfWork().run(async (m) => {
      await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, ['round:' + id]);
      const accounts = [];
      for (const [role, name] of [
        ['seller', 'Север Техника'],
        ['a', 'Вектор'],
        ['b', 'Контур'],
      ]) {
        const email = `${role}-${id}@example.invalid`;
        const [existing] = await m.query('SELECT id FROM users WHERE email_normalized=$1', [email]);
        if (existing) {
          if (role !== 'seller' || id !== 'seed') throw new Error('Demo identity collision');
          const [draft] = await m.query(
            `SELECT id FROM auctions WHERE creator_id=$1 ORDER BY created_at LIMIT 1`,
            [existing.id],
          );
          if (!draft) throw new Error('Incomplete demo data');
          return {
            auctionId: draft.id,
            existing: true,
            instructions: 'Используйте данные первого запуска или создайте новый demo:round.',
          };
        }
        accounts.push(await provision(m, ledger, id, hash, role, name));
      }
      const [{ id: auctionId }] = await m.query(
        `INSERT INTO auctions(seller_org_id,creator_id,title,description,
        city,category_id,quantity,unit,start_minor,step_minor,duration_seconds)
        VALUES ($1,$2,'Партия серверов Dell PowerEdge R740, 8 шт.','Восемь стоечных серверов с комплектами направляющих. Самовывоз со склада в Москве. Цена указана за всю партию.',
         'Москва',(SELECT id FROM categories WHERE code='equipment'),8,'шт',10000000,500000,120) RETURNING id`,
        [accounts[0].orgId, accounts[0].actorId],
      );
      return {
        auctionId,
        accounts,
        password,
        instructions: 'Войдите по email и паролю. Продавец публикует черновик с началом «сейчас».',
      };
    });
    console.log(JSON.stringify({ url: process.env.ALLOWED_ORIGINS?.split(',')[0], ...result }));
  } finally {
    await AppDataSource.destroy();
  }
}
