"""直接呼叫 analytical-four 的分析引擎跑一次分析（不經 HTTP、不部署），把結果檔寫到指定資料夾。

用法：python run_kit.py <分析輸入資料夾> <輸出資料夾> [--layers a|ab] [--csv <待分析資料>] [--baseline <基準資料>]
  - 分析輸入資料夾：含 analysis_config.json 與 current_daily.csv。
  - --csv：改用另一份待分析資料（列順序打亂、分批的測試用）。
  - --baseline：給了就以客訴模式執行，基準讀這個檔（分批測試用）；沒給就是每日模式。
  - 輸出資料夾必須在 repo 之外（結果檔含去識別化資料的個別數值）。
需要的環境：Kit 的 Python 套件（README 第 7 節），PYTHONPATH 由本腳本自己加上 Kit 的後端目錄。

階段的呼叫順序照 Kit 的 runs.py `_execute`：prepare_data、descriptive_stage、diagnostic_stage，第二層再加
ng_code_analysis。沒有經過的部分：上傳驗證、資料檢查、就緒檢查、執行紀錄（這些屬於第二階段，經部署後的系統驗證）。
"""
import argparse
import io
import json
import os
import platform
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve()
REPO = HERE.parents[3]
BACKEND = REPO / 'kits' / 'analytical-four-kit' / 'src' / 'backend'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('source')
    parser.add_argument('out')
    parser.add_argument('--layers', default='a', choices=['a', 'ab'])
    parser.add_argument('--csv')
    parser.add_argument('--baseline')
    args = parser.parse_args()
    out = Path(args.out).resolve()
    if out == REPO or REPO in out.parents:
        raise SystemExit('輸出資料夾必須在 repo 之外')
    results = out / 'results'
    results.mkdir(parents=True, exist_ok=True)
    if any(results.iterdir()):
        raise SystemExit('輸出資料夾已有結果檔，請換一個空的資料夾')

    source = Path(args.source).resolve()
    config = json.load(io.open(source / 'analysis_config.json', encoding='utf-8'))
    paths = config['data_source']
    paths['current_data']['descriptive'] = str(Path(args.csv).resolve() if args.csv else source / 'current_daily.csv')
    paths['baseline_data']['prescriptive'] = str(out / 'known_base_store.json')
    if args.baseline:
        config['mode'] = 'complain'
        paths['baseline_data']['descriptive'] = str(Path(args.baseline).resolve())
    derived = out / 'analysis_config.derived.json'
    json.dump(config, io.open(derived, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)

    # 引擎不應寫入工作目錄：在一個空的暫存目錄執行，結束時回報裡面多了什麼。
    scratch = tempfile.mkdtemp(prefix='ut-analysis-cwd-')
    os.chdir(scratch)
    sys.path.insert(0, str(BACKEND))
    import numpy
    import pandas
    import scipy
    import sklearn
    from app.analytical_four.engine.config_manager import ConfigManager
    from app.analytical_four.pipeline import Analytical_Four_System

    manager = ConfigManager(str(derived))
    if manager.load_config() is None:
        raise SystemExit('分析設定檔無法載入')
    system = Analytical_Four_System(manager)
    prefix = results.as_posix() + '/'
    seconds = {}

    def timed(name, work):
        began = time.perf_counter()
        value = work()
        seconds[name] = round(time.perf_counter() - began, 4)
        return value

    current, sample, baseline = timed('read-data', system.prepare_data)
    compare = timed('descriptive', lambda: system.descriptive_stage(current, sample, baseline, prefix))
    events = timed('diagnostic', lambda: system.diagnostic_stage(sample, baseline, compare, prefix))
    if 'b' in args.layers:
        if system.mode != 'daily':
            raise SystemExit('本腳本的第二層只跑每日模式')

        def ng():
            system.ng_code_analysis(mode=system.mode, observer=system.observer, serialization_results=events,
                                    output_path=prefix + 'ng_code_analysis.json')
            system.output_data(system.json_data_manager.load(input_path=system.prescriptive_baseline_path)['data'], prefix + 'known_base.json')
        timed('ng-code', ng)

    meta = {
        'mode': system.mode, 'layers': args.layers, 'rowsCurrent': len(current), 'rowsSample': len(sample), 'rowsBaseline': len(baseline),
        'events': len(events), 'notes': system.notes, 'missingFeatures': system.missing_features, 'seconds': seconds,
        'writtenToWorkingDirectory': sorted(os.listdir(scratch)),
        'environment': {'os': platform.platform(), 'python': platform.python_version(), 'numpy': numpy.__version__, 'pandas': pandas.__version__,
                        'scikit-learn': sklearn.__version__, 'scipy': scipy.__version__, 'hashSeed': os.environ.get('PYTHONHASHSEED', 'random')},
    }
    json.dump(meta, io.open(out / 'run-meta.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    print(json.dumps({k: meta[k] for k in ('mode', 'rowsCurrent', 'rowsSample', 'rowsBaseline', 'events', 'seconds')}, ensure_ascii=False))


main()
