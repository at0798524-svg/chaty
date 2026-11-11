# Chatly セットアップ手順（GitHub Pages + Supabase）

サーバーは不要です。**Supabase（無料プラン）** にデータを預け、画面は **GitHub Pages** で公開します。

## 1. Supabase のプロジェクトを作る

1. https://supabase.com を開いて「Start your project」→ GitHubでログイン
2. 「New project」を押して次を入力
   - Name：`chatly`（なんでもOK）
   - Database Password：「Generate a password」で自動生成 → メモしておく
   - Region：**Northeast Asia (Tokyo)**
3. 「Create new project」を押して、2〜3分待つ

## 2. メール確認をオフにする（重要）

左メニュー **Authentication** → **Sign In / Providers**（または Providers）→ **Email** を開き、
**「Confirm email」をオフ** にして Save。

※ これがオンだと新規登録ができません。

## 3. データベースを作る（SQLを貼って実行）

1. 左メニュー **SQL Editor** → **New query**
2. `schema.sql` の中身を **全部コピーして貼り付け**
3. 右下の緑の **Run** を押す → 「Success. No rows returned」と出ればOK
   （※ 1回だけ実行。もう一度実行するとエラーになります）

## 4. 設定値を supabase-config.js に貼る

1. 左下の歯車 **Project Settings** → **API**（または上の **Connect** ボタン）
2. 次の2つをコピーして `supabase-config.js` の `YOUR_...` と置き換える
   - **Project URL**（例：`https://abcdefgh.supabase.co`）
   - **anon public** キー（または **Publishable key**）

   ※ `"` の引用符は消さないでください。

## 5. GitHub で公開

1. リポジトリに次のファイルをアップロード（古い `firebase-config.js` / `firestore.rules` / `server.js` は削除）
   `index.html` / `style.css` / `script.js` / `supabase-config.js` / `schema.sql` / `README.md`
2. **Settings → Pages** → Branch を `main` / `(root)` にして Save
3. 数分後に `https://ユーザー名.github.io/リポジトリ名/` で開く

※ Firebaseと違い、ドメインの登録などは不要です。

## 管理者（他人のメッセージも削除できる）

SQL Editor で次を実行（`A1B2C3` は管理者にしたい人のID）。

```sql
update public.profiles set admin = true where code = 'A1B2C3';
```

## カスタマイズ（script.js の先頭）

- `NG_WORDS` … NGワード（`***` に置換）
- `STAMPS` … スタンプ。自分のイラストは `stamps/` フォルダに入れて `img: 'stamps/neko.png'` と書く

## 仕様メモ

- 画像は長辺1280pxに自動圧縮、音声は最大60秒（どちらもSupabaseのストレージに保存）
- NGワードフィルターはブラウザ側の簡易的なものです
- 友達検索は「ID完全一致」または「ニックネームの前方一致」
- パスワードを忘れた場合の再設定機能はありません
- 無料プランは1週間まったくアクセスがないと一時停止されます（ダッシュボードから再開可能）
