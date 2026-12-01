-- The product is now SkipUpdate (it was RemoteLive): client keys start with su_test_ and su_live_ instead of
-- rl_test_ and rl_live_ (SPEC.md section 2). Secret keys and AI keys are stored only as hashes, so keys made before
-- the rename stop working: make new ones in the panel.
UPDATE environments SET token = 'su_' || substr(token, 4) WHERE token LIKE 'rl\_%' ESCAPE '\';
