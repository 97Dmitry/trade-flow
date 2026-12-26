-- Служебные поля для связи исходной команды и публикации. В публичный payload не входят.
ALTER TABLE outbox
    ADD COLUMN correlation_id uuid,
    ADD COLUMN traceparent text CHECK (traceparent ~ '^00-[a-f0-9]{32}-[a-f0-9]{16}-01$');
