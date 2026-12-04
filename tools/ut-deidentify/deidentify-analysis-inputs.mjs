// 把 Analytical-Four 跑一次分析要的整組輸入去識別化（D246）。方法與審閱流程見同資料夾的 README.md。
// 第一步（只寫本機審閱檔，不寫任何輸出資料）：
//   node tools/ut-deidentify/deidentify-analysis-inputs.mjs <原專案根目錄> --report <repo 之外的資料夾>
// 第二步（審閱檔的「決定」欄填完之後）：
//   node tools/ut-deidentify/deidentify-analysis-inputs.mjs <原專案根目錄> --rules <審閱後的審閱檔> --out <repo 之外的空資料夾>
// 其他參數：--config <設定檔，預設 data/raw/config/ut_config_v7.json>、--keep-values（量測值不縮放，輸出不可離開這台機器）
//   第一步另有：--review-name <檔名>（預設 審閱檔.csv）、--overwrite（覆寫同名的審閱檔）、--carry <舊的審閱檔>（把已填的決定搬到新檔）
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Stop, run } from './analysis-inputs.mjs';

const args = process.argv.slice(2);
const options = { config: 'data/raw/config/ut_config_v7.json', repo: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..') };
const positional = [];
for (let i = 0; i < args.length; i++) {
  const name = args[i];
  if (name === '--keep-values') options.keepValues = true;
  else if (name === '--overwrite') options.overwrite = true;
  else if (['--config', '--report', '--rules', '--out', '--review-name', '--carry'].includes(name)) {
    if (args[i + 1] === undefined) { console.error(`${name} 後面要接路徑`); process.exit(2); }
    options[name === '--review-name' ? 'reviewName' : name.slice(2)] = args[++i];
  } else if (name.startsWith('--')) { console.error(`不認得的參數：${name}`); process.exit(2); } else positional.push(name);
}
if (positional.length !== 1 || (!options.report && !options.out)) {
  console.error('用法：node tools/ut-deidentify/deidentify-analysis-inputs.mjs <原專案根目錄> (--report <資料夾> [--review-name <檔名>] [--overwrite] [--carry <舊的審閱檔>] | --rules <審閱檔> --out <資料夾>) [--config <設定檔>] [--keep-values]');
  process.exit(2);
}
try {
  const result = run({ ...options, root: positional[0] });
  if (result.mode === 'report') {
    console.log(`已寫出審閱檔：${result.file}（含原始文字，只能留在這台機器）`);
    console.log(JSON.stringify(result.counts, null, 2));
  } else {
    console.log(`已寫出 ${result.files} 個檔案到 ${result.folder}`);
    console.log(JSON.stringify(result.replaced, null, 2));
  }
} catch (error) {
  if (!(error instanceof Stop)) {
    // 未預期的錯誤：訊息裡可能帶著資料值，所以只印錯誤的種類與程式位置
    console.error(`未預期的錯誤（${error?.name ?? 'Error'}）；若輸出資料夾已有檔案，請整個刪掉重跑`);
    for (const frame of String(error?.stack ?? '').split('\n').filter(l => /^\s+at /.test(l)).slice(0, 4)) console.error(frame);
    process.exit(1);
  }
  console.error(error.message);
  for (const line of error.lines) console.error('  ' + line);
  process.exit(1);
}
