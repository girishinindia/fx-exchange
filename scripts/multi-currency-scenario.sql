\set ON_ERROR_STOP 1
\pset format aligned
\pset tuples_only off
BEGIN;
SET LOCAL ROLE ex_security;
INSERT INTO ex.platform_user (full_name,email,password_hash,must_change_password) VALUES ('Super T','super-t@test.invalid','h',false) RETURNING id AS sid \gset
SET LOCAL ROLE ex_platform;
SELECT ex.fn_platform_create_company(jsonb_build_object('actor', :sid, 'legal_name','Story Co','admin_name','Admin','admin_email','admin@story.invalid','admin_password_hash','h')) AS co \gset
SET LOCAL ROLE ex_app;
SELECT set_config('app.company_id', (:'co'::jsonb->>'company_id'), true), set_config('app.user_id', (:'co'::jsonb->>'admin_id'), true) \g /dev/null
SELECT ex.fn_complete_profile('{"full_name":"Admin"}') \g /dev/null
SELECT ex.fn_complete_company_setup('{"legal_name":"Story Co","primary_currency":"INR","base_currency":"USD"}') \g /dev/null
INSERT INTO ex.company_currency (currency_code) VALUES ('EUR'),('GBP'),('CNY');
INSERT INTO ex.party (party_code, full_name, is_depositor, is_client) VALUES ('A','Company A',true,true),('B','Company B',true,true),('TK','TK',false,true),('SCRM','SCRM supplier',true,false);
SELECT id AS pa FROM ex.party WHERE party_code='A' \gset
SELECT id AS pb FROM ex.party WHERE party_code='B' \gset
SELECT id AS tk FROM ex.party WHERE party_code='TK' \gset
SELECT id AS sc FROM ex.party WHERE party_code='SCRM' \gset
\echo == company opening
SELECT ex.fn_post_company_opening('{"date":"2026-12-01","lines":[{"currency":"USD","via":"BANK","amount":5000},{"currency":"GBP","via":"CASH","amount":20000,"rate":1.26}]}');
\echo == party openings
SELECT ex.fn_post_party_opening(jsonb_build_object('party_id', :tk, 'date','2026-12-01','lines','[{"currency":"USD","amount":1000,"side":"OWES_US"}]'::jsonb))->>'voucher_no';
SELECT ex.fn_post_party_opening(jsonb_build_object('party_id', :pa, 'date','2026-12-01','lines','[{"currency":"EUR","amount":500,"side":"WE_OWE","rate":1.08}]'::jsonb))->>'voucher_no';
\echo == 1 deposit A 10000 USD bank
SELECT ex.fn_post_trade(jsonb_build_object('party_id', :pa,'date','2026-12-02','in','{"currency":"USD","amount":10000,"via":"BANK"}'::jsonb,'out','{"currency":"USD","amount":10000,"via":"ACCOUNT"}'::jsonb));
\echo == 2 exchange B EUR->GBP (preview then post)
SELECT jsonb_pretty(ex.fn_trade_calc(jsonb_build_object('party_id', :pb,'in','{"currency":"EUR","amount":10000,"via":"CASH","rate":1.088}'::jsonb,'out','{"currency":"GBP","amount":8500,"via":"CASH","rate":1.28}'::jsonb)));
SELECT ex.fn_post_trade(jsonb_build_object('party_id', :pb,'date','2026-12-03','in','{"currency":"EUR","amount":10000,"via":"CASH","rate":1.088}'::jsonb,'out','{"currency":"GBP","amount":8500,"via":"CASH","rate":1.28}'::jsonb));
\echo == 3 purchase RMB from SCRM on credit
SELECT ex.fn_post_trade(jsonb_build_object('party_id', :sc,'date','2026-12-04','in','{"currency":"CNY","amount":109307,"via":"BANK","per_base":7.21}'::jsonb,'out','{"currency":"USD","amount":15160.47,"via":"ACCOUNT"}'::jsonb));
\echo == 4 sale RMB to TK on credit
SELECT ex.fn_post_trade(jsonb_build_object('party_id', :tk,'date','2026-12-04','client_ref','sale-1','in','{"currency":"USD","amount":15287.69,"via":"ACCOUNT"}'::jsonb,'out','{"currency":"CNY","amount":109307,"via":"BANK","per_base":7.15}'::jsonb));
\echo == 4b same client_ref again -> duplicate
SELECT ex.fn_post_trade(jsonb_build_object('party_id', :tk,'date','2026-12-04','client_ref','sale-1','in','{"currency":"USD","amount":15287.69,"via":"ACCOUNT"}'::jsonb,'out','{"currency":"CNY","amount":109307,"via":"BANK","per_base":7.15}'::jsonb));
\echo == 5 TK pays, 6 we pay SCRM, 7 pay A 500 EUR back from cash
SELECT ex.fn_post_trade(jsonb_build_object('party_id', :tk,'date','2026-12-05','in','{"currency":"USD","amount":15287.69,"via":"BANK"}'::jsonb,'out','{"currency":"USD","amount":15287.69,"via":"ACCOUNT"}'::jsonb))->>'kind';
SELECT ex.fn_post_trade(jsonb_build_object('party_id', :sc,'date','2026-12-05','in','{"currency":"USD","amount":15160.47,"via":"ACCOUNT"}'::jsonb,'out','{"currency":"USD","amount":15160.47,"via":"BANK"}'::jsonb))->>'kind';
SELECT ex.fn_post_trade(jsonb_build_object('party_id', :pa,'date','2026-12-05','in','{"currency":"EUR","amount":500,"via":"ACCOUNT"}'::jsonb,'out','{"currency":"EUR","amount":500,"via":"CASH"}'::jsonb));
\echo == refusals
\set ON_ERROR_STOP 0
SAVEPOINT s; SELECT ex.fn_post_trade(jsonb_build_object('party_id', :pb,'in','{"currency":"USD","amount":100,"via":"CASH"}'::jsonb,'out','{"currency":"GBP","amount":99999,"via":"CASH"}'::jsonb)); ROLLBACK TO s;
SAVEPOINT s; SELECT ex.fn_post_trade(jsonb_build_object('party_id', :pb,'in','{"currency":"EUR","amount":100,"via":"CASH"}'::jsonb,'out','{"currency":"EUR","amount":100,"via":"ACCOUNT"}'::jsonb)); ROLLBACK TO s;
SAVEPOINT s; SELECT ex.fn_post_trade(jsonb_build_object('party_id', :pb,'in','{"currency":"EUR","amount":100,"via":"CASH","rate":1.1}'::jsonb,'out','{"currency":"EUR","amount":100,"via":"BANK"}'::jsonb)); ROLLBACK TO s;
SAVEPOINT s; SELECT ex.fn_post_party_opening(jsonb_build_object('party_id', :tk,'lines','[{"currency":"USD","amount":5,"side":"OWES_US"}]'::jsonb)); ROLLBACK TO s;
SAVEPOINT s; INSERT INTO ex.trade (voucher_id,trade_date,kind,party_id,in_currency,in_amount,in_via,in_value,out_currency,out_amount,out_via,out_value,profit_currency) VALUES (1,now(),'SALE',1,'USD',1,'CASH',1,'USD',1,'CASH',1,'USD'); ROLLBACK TO s;
\set ON_ERROR_STOP 1
\echo == trial balance by currency
SELECT * FROM ex.fn_currency_trial_balance(NULL, NULL);
\echo == party balances
SELECT party_code, currency_code, fx, book_value, position FROM ex.v_party_currency_balance ORDER BY 1,2;
\echo == P/L by currency
SELECT currency_code, entries, fx_out, fetched, cost, profit FROM ex.v_currency_pl ORDER BY 1;
\echo == TK ledger
SELECT voucher_date, voucher_no, coalesce(kind,voucher_type) k, currency_code cur, debit_fx, credit_fx, balance_fx FROM ex.v_party_currency_ledger WHERE party_id=:tk ORDER BY voucher_date, voucher_id;
\echo == books balance (must be 0) and ledger P/L
SELECT sum(CASE dc WHEN 'D' THEN inr_amount ELSE -inr_amount END) AS must_be_zero FROM ex.voucher_line;
SELECT a.code, sum(CASE l.dc WHEN 'C' THEN l.inr_amount ELSE -l.inr_amount END) cr_balance FROM ex.voucher_line l JOIN ex.account a ON a.id=l.account_id WHERE a.code IN ('FX-MARGIN','FX-LOSS','ROUNDING','OB-EQUITY','PARTY-AC') GROUP BY 1 ORDER BY 1;
SELECT code, name FROM ex.account WHERE account_group IN ('CASH_BANK','PARTY') ORDER BY code;
\echo == reverse the exchange, P/L for GBP goes
SELECT id AS vp FROM ex.voucher WHERE voucher_no LIKE '%/TRD/00007' \gset
SELECT ex.fn_reverse_voucher(:vp, 'unwinding the EUR payment first') \g /dev/null
SELECT id AS vx FROM ex.voucher WHERE voucher_no LIKE '%/TRD/00002' \gset
SELECT ex.fn_reverse_voucher(:vx, 'entered by mistake in the test') \g /dev/null
SELECT currency_code, profit FROM ex.v_currency_pl ORDER BY 1;
SELECT currency_code, closing_cash, closing_bank, closing_value, profit FROM ex.fn_currency_trial_balance('2026-12-02','2026-12-31');
\echo == delete the company (purge path)
SELECT code AS ccode FROM ex.company \gset
RESET ROLE; SET LOCAL ROLE ex_platform;
SELECT ex.fn_platform_delete_company(jsonb_build_object('actor', :sid, 'company_id', (:'co'::jsonb->>'company_id')::bigint, 'confirm_code', :'ccode', 'reason','scenario finished, remove it', 'block_first', true));
RESET ROLE;
SELECT (SELECT count(*) FROM ex.trade) trades_left, (SELECT count(*) FROM ex.voucher) vouchers_left, (SELECT count(*) FROM ex.company) companies_left;
ROLLBACK;
