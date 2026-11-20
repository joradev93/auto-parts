-- The version of the system prompt, tools, model and thinking setting a
-- conversation was started with. Thinking blocks in the history are bound to
-- that request prefix: after a change the API rejects them (400), so the
-- conversation is closed and a new one starts. NULL (older rows) never matches.
ALTER TABLE ai_conversations ADD COLUMN prompt_version CHAR(16) NULL;
