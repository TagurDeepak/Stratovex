CREATE UNIQUE INDEX paper_terminal ON paper_event ((result->>'orderId'))
 WHERE result ? 'orderId';
CREATE INDEX paper_open ON paper_event(seq) WHERE result->>'status'='open';
CREATE VIEW pending_paper AS
 SELECT e.* FROM paper_event e WHERE e.result->>'status'='open'
 AND NOT EXISTS (SELECT 1 FROM paper_event t WHERE t.result ? 'orderId' AND t.result->>'orderId'=e.id::text);
CREATE INDEX paper_policy ON paper_event(portfolio_id,seq DESC) WHERE result->>'status'='policy';
