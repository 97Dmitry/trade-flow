export const recipients = `
  SELECT user_id, org_id, $2, $3, $4
  FROM memberships
  WHERE status = 'active'
    AND (
      org_id = $1
      OR (
        $3 = 'LOST'
        AND org_id IN (
          SELECT p.org_id
          FROM auction_participants p
          JOIN deals d ON d.auction_id = p.auction_id
          WHERE p.auction_id = $4
            AND p.org_id <> d.buyer_org_id
        )
      )
    )
`;
