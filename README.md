# Pantry

家の買い物リストを、ふたりで共有する PWA。

- 商品の登録（名前・バーコード・よく買うお店）、メモアプリのリストの取り込み
- 商品の一覧から買い物リストへ追加（お店ごとに表示、「今いるお店」で絞り込み）
- リストの商品をタップすると数とメモを付けられる
- 買ったら1タップでリストから消え、いつ・どこで買ったかが「記録」に残る（日付とお店は後から直せる）
- オフラインでも動き、つながったら同期

Stack: Vite + TypeScript (no framework), Supabase (Postgres + RLS + Auth + Realtime), GitHub Pages.

## 開発

```sh
npm install
npm run dev     # Supabase 未設定ならデモモード（この端末だけ）
npm test        # import / store / UI / RLS（PGlite で実際の SQL を検証）
npm run build
```

## Supabase の設定（最初の1回）

ログインはメールアドレス＋パスワード（メールは送らない設定。Supabase 標準のメール送信はチームメンバー宛てにしか届かないため）。

1. Supabase アカウントを作成し、ターミナルで `npx supabase login`。
2. プロジェクト作成（リージョン Tokyo）とリンク: `npx supabase projects create pantry --region ap-northeast-1 ...` → `npx supabase link --project-ref <ref>`
3. スキーマ: `npx supabase db push --remote`
4. 認証設定: `npx supabase config push`（`supabase/config.jsonc` の `[auth]`: メール確認オフ、サイト URL）
5. `npx supabase projects api-keys --project-ref <ref>` の URL と anon key を
   - ローカル: `.env.local` に `VITE_SUPABASE_URL=...` / `VITE_SUPABASE_ANON_KEY=...`
   - GitHub: リポジトリの Actions **Variables** に同じ名前で登録
   （anon key は公開前提のキー。データは RLS で世帯メンバーだけに制限。service_role key は使わないこと）
6. ふたりとも登録が済んだら `supabase/config.jsonc` の `enable_signup = false` にして `config push`。

## 使い方の流れ

1. 1人目が新規登録 → 世帯「我が家」が自動で作られる。
2. 設定 →「リストを取り込む」でいつもの買い物リストを貼り付け。
3. 設定 →「パートナーを招待」でリンクを送る（7日間・1回だけ有効）。パートナーはリンクを開いて新規登録。
4. 買うものを「商品」か「＋ 買うものを追加」からリストに入れ、お店で丸をタップ。

## データの仕組み

- 買った記録は `stock_events` の `kind = 'purchase'`。在庫管理をしていた頃の行（使用・数え直し・廃棄）と列（`products.qty` / `min_qty` / `unit`、`households.lead_days` など）は DB に残っているが、アプリは使わない。
- 端末側は変更をすぐ画面に反映し、送信待ちキュー（localStorage）から順に送る。各操作は端末で作った UUID を持つので再送しても二重にならない。
