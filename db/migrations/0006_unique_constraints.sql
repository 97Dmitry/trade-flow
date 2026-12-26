-- Эти ограничения уже созданы в 0002, 0004 и 0005. Сохраняем номер
-- миграции и проверяем наличие индексов вместо повторного создания.
DO $$
BEGIN
  PERFORM 'journal_transactions_kind_business_ref_key'::regclass,
          'deals_auction_id_key'::regclass, 'deals_winning_bid_id_key'::regclass,
          'deals_journal_transaction_id_key'::regclass, 'holds_bid_id_key'::regclass,
          'idx_holds_auction_active_one'::regclass;
END $$;
