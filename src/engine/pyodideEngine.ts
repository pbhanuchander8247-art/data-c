import type {
  CleaningStep,
  PipelineResult,
} from './types';

const PYODIDE_INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.5/full/';

// Python script executed inside Pyodide with real pandas + numpy.
// All user data and parameters are passed strictly via JSON payload (`payload_json`).
const PYTHON_CORE_SCRIPT = `
import json
import math
import re
import time
import warnings
import numpy as np
import pandas as pd

warnings.filterwarnings("ignore", category=UserWarning)
warnings.filterwarnings("ignore", category=FutureWarning)

ORIG_IDX_COL = "__tidyframe_orig_idx__"
BOOL_MAP = {
    "true": True, "t": True, "yes": True, "y": True, "1": True, "1.0": True,
    "false": False, "f": False, "no": False, "n": False, "0": False, "0.0": False,
}
DEFAULT_PLACEHOLDERS = [
    "", "n/a", "na", "null", "none", "nan", "-", "--", "tbd", "unknown", "missing", "#n/a"
]

def _is_missing_scalar(val):
    if val is None:
        return True
    try:
        if pd.isna(val):
            return True
    except Exception:
        pass
    if isinstance(val, float) and (math.isnan(val) or math.isinf(val)):
        return True
    return False

def _to_json_scalar(val, date_fmt_override=None):
    if _is_missing_scalar(val):
        return None
    if isinstance(val, (pd.Timestamp, np.datetime64)):
        ts = pd.Timestamp(val)
        if pd.isna(ts):
            return None
        if date_fmt_override:
            return ts.strftime(date_fmt_override)
        if ts.hour == 0 and ts.minute == 0 and ts.second == 0:
            return ts.strftime("%Y-%m-%d")
        return ts.strftime("%Y-%m-%d %H:%M:%S")
    if isinstance(val, (bool, np.bool_)):
        return bool(val)
    if isinstance(val, (int, np.integer)):
        return int(val)
    if isinstance(val, (float, np.floating)):
        f = float(val)
        if math.isnan(f) or math.isinf(f):
            return None
        if f.is_integer() and abs(f) < 1e15:
            return int(f) if abs(f) == 0 else round(f, 6)
        return round(f, 6)
    return str(val)

def _safe_float(val):
    if _is_missing_scalar(val):
        return None
    try:
        f = float(val)
        if math.isnan(f) or math.isinf(f):
            return None
        return round(f, 4)
    except Exception:
        return None

def _parse_datetime_series(series, dayfirst=False):
    non_null = series.dropna()
    if len(non_null) == 0:
        return pd.to_datetime(series, errors="coerce")
    try:
        return pd.to_datetime(series, errors="coerce", format="mixed", dayfirst=dayfirst)
    except TypeError:
        return pd.to_datetime(series, errors="coerce", dayfirst=dayfirst)

def _strip_numeric_symbols(series):
    def clean_one(v):
        if _is_missing_scalar(v):
            return np.nan
        if isinstance(v, (int, float, np.number)):
            return v
        s = str(v).strip()
        if s == "":
            return np.nan
        # Handle accounting negative parentheses e.g. ($1,200.50)
        neg = False
        if s.startswith("(") and s.endswith(")"):
            neg = True
            s = s[1:-1]
        s = re.sub(r"(?i)\\b(usd|eur|gbp|inr|cad|aud)\\b", "", s)
        s = re.sub(r"[$,€£¥%,\\s]", "", s)
        if neg and s and not s.startswith("-"):
            s = "-" + s
        return s
    return series.map(clean_one)

def _infer_hint(series):
    if pd.api.types.is_numeric_dtype(series) or pd.api.types.is_datetime64_any_dtype(series) or pd.api.types.is_bool_dtype(series):
        return None
    non_null = series.dropna()
    if len(non_null) < 2:
        return None
    sample = non_null.head(200)
    lowered = sample.astype(str).str.strip().str.lower()
    if lowered.isin(BOOL_MAP.keys()).mean() >= 0.95:
        return "boolean"
    num_candidate = _strip_numeric_symbols(sample)
    num_parsed = pd.to_numeric(num_candidate, errors="coerce")
    if num_parsed.notna().mean() >= 0.80:
        return "numeric"
    # Skip datetime hint if all look like plain integers (e.g. zip codes / IDs)
    looks_plain_int = sample.astype(str).str.strip().str.match(r"^-?\\d+$").all()
    if not looks_plain_int:
        dt_parsed = _parse_datetime_series(sample)
        if dt_parsed.notna().mean() >= 0.80:
            return "datetime"
    return None

def _detect_column_role(col_name, series, unique_count, non_null_count):
    lower_name = str(col_name).lower()
    if pd.api.types.is_bool_dtype(series):
        return "boolean"
    if pd.api.types.is_datetime64_any_dtype(series):
        return "datetime"
    if pd.api.types.is_numeric_dtype(series):
        return "numeric"
    if re.search(r"(^id$|_id$|uuid|sku|code$)", lower_name) and non_null_count > 0 and (unique_count / non_null_count) >= 0.7:
        return "id"
    if non_null_count == 0:
        return "text"
    if unique_count <= 25 or (unique_count / non_null_count) <= 0.35:
        return "categorical"
    return "text"

def _compute_metrics(df):
    data_cols = [c for c in df.columns if c != ORIG_IDX_COL]
    sub = df[data_cols] if data_cols else df.iloc[:, 0:0]
    row_count = int(len(sub))
    col_count = int(len(data_cols))
    total_cells = row_count * col_count
    missing_cells = int(sub.isna().sum().sum()) if col_count > 0 else 0
    missing_pct = round((missing_cells / total_cells * 100.0), 1) if total_cells > 0 else 0.0
    dup_rows = int(sub.duplicated().sum()) if col_count > 0 and row_count > 0 else 0
    try:
        mem_bytes = int(sub.memory_usage(deep=True).sum())
    except Exception:
        mem_bytes = 0
    return {
        "rowCount": row_count,
        "colCount": col_count,
        "missingCells": missing_cells,
        "missingPct": missing_pct,
        "duplicateRows": dup_rows,
        "memoryBytes": mem_bytes,
    }

def _compute_column_stats(df, date_fmt_map):
    data_cols = [c for c in df.columns if c != ORIG_IDX_COL]
    total_rows = len(df)
    stats_list = []
    for col in data_cols:
        s = df[col]
        dtype_str = str(s.dtype)
        null_count = int(s.isna().sum())
        non_null_count = int(total_rows - null_count)
        null_pct = round((null_count / total_rows * 100.0), 1) if total_rows > 0 else 0.0
        unique_count = int(s.nunique(dropna=True))

        non_null_s = s.dropna()
        sample_vals = [_to_json_scalar(v, date_fmt_map.get(col)) for v in non_null_s.head(4).tolist()]
        sample_strs = [str(v) for v in sample_vals if v is not None]

        top_values = []
        mode_info = None
        if non_null_count > 0:
            vc = non_null_s.map(lambda v: str(_to_json_scalar(v, date_fmt_map.get(col)))).value_counts().head(6)
            for idx_vc, (val_str, cnt) in enumerate(vc.items()):
                entry = {
                    "value": val_str,
                    "count": int(cnt),
                    "pct": round((int(cnt) / non_null_count * 100.0), 1),
                }
                top_values.append(entry)
                if idx_vc == 0:
                    mode_info = entry

        whitespace_count = 0
        if pd.api.types.is_object_dtype(s) or pd.api.types.is_string_dtype(s):
            str_s = non_null_s.astype(str)
            ws_mask = (str_s != str_s.str.strip()) | str_s.str.contains(r"  +", regex=True)
            whitespace_count = int(ws_mask.sum())

        numeric_info = None
        if pd.api.types.is_numeric_dtype(s) and not pd.api.types.is_bool_dtype(s) and non_null_count > 0:
            clean_num = pd.to_numeric(s, errors="coerce").dropna()
            if len(clean_num) > 0:
                q1_val = float(clean_num.quantile(0.25))
                q3_val = float(clean_num.quantile(0.75))
                iqr_val = q3_val - q1_val
                lower_fence = q1_val - 1.5 * iqr_val
                upper_fence = q3_val + 1.5 * iqr_val
                outlier_cnt = int(((clean_num < lower_fence) | (clean_num > upper_fence)).sum()) if iqr_val > 0 else 0
                numeric_info = {
                    "sum": _safe_float(clean_num.sum()),
                    "min": _safe_float(clean_num.min()),
                    "q1": _safe_float(q1_val),
                    "median": _safe_float(clean_num.median()),
                    "mean": _safe_float(clean_num.mean()),
                    "q3": _safe_float(q3_val),
                    "max": _safe_float(clean_num.max()),
                    "std": _safe_float(clean_num.std()) if len(clean_num) > 1 else 0.0,
                    "iqr": _safe_float(iqr_val),
                    "outlierCount": outlier_cnt,
                }

        date_range = None
        if pd.api.types.is_datetime64_any_dtype(s) and non_null_count > 0:
            fmt = date_fmt_map.get(col)
            date_range = {
                "min": _to_json_scalar(non_null_s.min(), fmt),
                "max": _to_json_scalar(non_null_s.max(), fmt),
            }

        role = _detect_column_role(col, s, unique_count, non_null_count)

        stats_list.append({
            "name": col,
            "dtype": dtype_str,
            "role": role,
            "nonNullCount": non_null_count,
            "nullCount": null_count,
            "nullPct": null_pct,
            "uniqueCount": unique_count,
            "sampleValues": sample_strs,
            "topValues": top_values,
            "mode": mode_info,
            "numeric": numeric_info,
            "dateRange": date_range,
            "whitespaceCount": whitespace_count,
            "inferredHint": _infer_hint(s),
        })
    return stats_list

def _py_date_fmt(fmt_label):
    if fmt_label == "MM/DD/YYYY":
        return "%m/%d/%Y"
    if fmt_label == "DD/MM/YYYY":
        return "%d/%m/%Y"
    return "%Y-%m-%d"

def _count_series_changes(before_s, after_s):
    b_na = before_s.isna()
    a_na = after_s.isna()
    both_na = b_na & a_na
    diff_na = b_na ^ a_na
    both_valid = ~b_na & ~a_na
    changed_valid = 0
    if both_valid.any():
        b_vals = before_s[both_valid].astype(str)
        a_vals = after_s[both_valid].astype(str)
        changed_valid = int((b_vals != a_vals).sum())
    return int(diff_na.sum()) + changed_valid

def run_pipeline(payload_json):
    t0 = time.time()
    payload = json.loads(payload_json)
    columns = payload.get("columns", [])
    rows = payload.get("rows", [])
    steps = payload.get("steps", [])

    # Construct raw DataFrame safely preserving string/raw values
    if len(columns) == 0:
        df_orig = pd.DataFrame()
    else:
        df_orig = pd.DataFrame(rows, columns=columns)
        # Replace Python None cleanly with np.nan where appropriate
        df_orig = df_orig.where(pd.notna(df_orig), np.nan)

    original_metrics = _compute_metrics(df_orig)
    df = df_orig.copy()
    df[ORIG_IDX_COL] = np.arange(len(df), dtype=np.int64)

    renamed_map = {c: c for c in columns}  # current -> original
    date_fmt_map = {}
    step_logs = []

    for step in steps:
        if not step.get("enabled", True):
            continue
        step_id = step.get("id", "")
        step_type = step.get("type", "")
        label = step.get("label", step_type)
        params = step.get("params", {}) or {}
        rows_before = int(len(df))
        affected_cells = 0
        coerced_to_null = 0
        notes = []

        data_cols = [c for c in df.columns if c != ORIG_IDX_COL]
        req_cols = params.get("columns")
        if req_cols and len(req_cols) > 0:
            target_cols = [c for c in req_cols if c in data_cols]
        else:
            target_cols = list(data_cols)

        if step_type == "normalize_placeholders":
            raw_tokens = params.get("placeholders") or DEFAULT_PLACEHOLDERS
            token_set = {str(t).strip().lower() for t in raw_tokens}
            for col in target_cols:
                s = df[col]
                if pd.api.types.is_numeric_dtype(s) or pd.api.types.is_datetime64_any_dtype(s):
                    continue
                mask = s.notna() & s.astype(str).str.strip().str.lower().isin(token_set)
                cnt = int(mask.sum())
                if cnt > 0:
                    df.loc[mask, col] = np.nan
                    affected_cells += cnt
            notes.append(f"Converted {affected_cells} placeholder cell(s) to NaN.")

        elif step_type == "strip_whitespace":
            collapse = params.get("collapseSpaces", True)
            for col in target_cols:
                s = df[col]
                if not (pd.api.types.is_object_dtype(s) or pd.api.types.is_string_dtype(s)):
                    continue
                before = s.copy()
                mask = s.notna()
                if mask.any():
                    cleaned = s[mask].astype(str).str.strip()
                    if collapse:
                        cleaned = cleaned.str.replace(r"\\s+", " ", regex=True)
                    df.loc[mask, col] = cleaned
                    affected_cells += _count_series_changes(before, df[col])
            notes.append(f"Trimmed whitespace in {affected_cells} cell(s).")

        elif step_type == "case_normalize":
            mode = params.get("caseMode", "lower")
            for col in target_cols:
                s = df[col]
                if not (pd.api.types.is_object_dtype(s) or pd.api.types.is_string_dtype(s)):
                    continue
                before = s.copy()
                mask = s.notna()
                if mask.any():
                    str_s = s[mask].astype(str)
                    if mode == "upper":
                        df.loc[mask, col] = str_s.str.upper()
                    elif mode == "title":
                        df.loc[mask, col] = str_s.str.title()
                    else:
                        df.loc[mask, col] = str_s.str.lower()
                    affected_cells += _count_series_changes(before, df[col])
            notes.append(f"Normalized casing ({mode}) in {affected_cells} cell(s).")

        elif step_type == "drop_duplicates":
            keep_raw = params.get("keep", "first")
            keep = False if keep_raw == "none" else keep_raw
            subset = [c for c in (req_cols or []) if c in data_cols]
            if not subset:
                subset = data_cols
            if len(subset) > 0:
                df = df.drop_duplicates(subset=subset, keep=keep)
            removed = rows_before - int(len(df))
            notes.append(f"Removed {removed} duplicate row(s) (keep={keep_raw}).")

        elif step_type == "fill_missing":
            strategy = params.get("strategy", "mode")
            const_val = params.get("constantValue", "")
            for col in target_cols:
                null_before = int(df[col].isna().sum())
                if null_before == 0:
                    continue
                if strategy in ("mean", "median"):
                    if pd.api.types.is_bool_dtype(df[col]):
                        notes.append(f"Skipped '{col}' (boolean column).")
                        continue
                    num_s = pd.to_numeric(_strip_numeric_symbols(df[col]), errors="coerce")
                    if num_s.notna().any():
                        val = float(num_s.mean()) if strategy == "mean" else float(num_s.median())
                        val = round(val, 4)
                        if pd.api.types.is_numeric_dtype(df[col]):
                            df[col] = df[col].fillna(val)
                        else:
                            df[col] = num_s.fillna(val)
                        affected_cells += null_before - int(df[col].isna().sum())
                    else:
                        notes.append(f"Skipped '{col}' (no numeric values for {strategy}).")
                elif strategy == "mode":
                    modes = df[col].mode(dropna=True)
                    if len(modes) > 0:
                        df[col] = df[col].fillna(modes.iloc[0])
                        affected_cells += null_before - int(df[col].isna().sum())
                elif strategy == "ffill":
                    df[col] = df[col].ffill()
                    affected_cells += null_before - int(df[col].isna().sum())
                elif strategy == "bfill":
                    df[col] = df[col].bfill()
                    affected_cells += null_before - int(df[col].isna().sum())
                elif strategy == "constant":
                    fill_v = const_val
                    if pd.api.types.is_numeric_dtype(df[col]):
                        try:
                            fill_v = float(const_val)
                        except Exception:
                            df[col] = df[col].astype(object)
                    df[col] = df[col].fillna(fill_v)
                    affected_cells += null_before - int(df[col].isna().sum())
            notes.append(f"Imputed {affected_cells} missing cell(s) using {strategy}.")

        elif step_type == "drop_missing_rows":
            how = params.get("how", "any")
            subset = [c for c in (req_cols or []) if c in data_cols]
            if not subset:
                subset = data_cols
            if len(subset) > 0:
                df = df.dropna(subset=subset, how=how)
            removed = rows_before - int(len(df))
            notes.append(f"Dropped {removed} row(s) with missing values (how={how}).")

        elif step_type == "drop_columns":
            to_drop = [c for c in (req_cols or []) if c in data_cols]
            if to_drop:
                df = df.drop(columns=to_drop)
                for c in to_drop:
                    renamed_map.pop(c, None)
                    date_fmt_map.pop(c, None)
                notes.append(f"Dropped column(s): {', '.join(to_drop)}.")

        elif step_type == "rename_column":
            old_name = params.get("oldName", "")
            new_name = str(params.get("newName", "")).strip()
            if old_name in data_cols and new_name and new_name != old_name:
                if new_name in data_cols:
                    notes.append(f"Skipped rename: '{new_name}' already exists.")
                else:
                    df = df.rename(columns={old_name: new_name})
                    orig_col = renamed_map.pop(old_name, old_name)
                    renamed_map[new_name] = orig_col
                    if old_name in date_fmt_map:
                        date_fmt_map[new_name] = date_fmt_map.pop(old_name)
                    notes.append(f"Renamed '{old_name}' to '{new_name}'.")

        elif step_type == "fill_column":
            fill_mode = params.get("fillMode", "missing_only")
            const_val = params.get("constantValue", "")
            for col in target_cols:
                before = df[col].copy()
                if fill_mode == "all_rows":
                    df[col] = const_val
                else:
                    if pd.api.types.is_numeric_dtype(df[col]):
                        try:
                            df[col] = df[col].fillna(float(const_val))
                        except Exception:
                            df[col] = df[col].astype(object).fillna(const_val)
                    else:
                        df[col] = df[col].fillna(const_val)
                affected_cells += _count_series_changes(before, df[col])
            notes.append(f"Filled {affected_cells} cell(s) in {len(target_cols)} column(s).")

        elif step_type == "cast_type":
            target_type = params.get("targetType", "string")
            strip_sym = params.get("stripSymbols", True)
            day_first = bool(params.get("dayFirst", False))
            fmt_label = params.get("dateFormat", "YYYY-MM-DD")
            for col in target_cols:
                before_na = int(df[col].isna().sum())
                before_s = df[col].copy()
                if target_type == "numeric":
                    src = _strip_numeric_symbols(df[col]) if strip_sym else df[col]
                    df[col] = pd.to_numeric(src, errors="coerce")
                    after_na = int(df[col].isna().sum())
                    coerced = max(0, after_na - before_na)
                    coerced_to_null += coerced
                    date_fmt_map.pop(col, None)
                    affected_cells += _count_series_changes(before_s, df[col])
                    if coerced > 0:
                        notes.append(f"'{col}': coerced {coerced} invalid value(s) to NaN.")
                elif target_type == "datetime":
                    df[col] = _parse_datetime_series(df[col], dayfirst=day_first)
                    date_fmt_map[col] = _py_date_fmt(fmt_label)
                    after_na = int(df[col].isna().sum())
                    coerced = max(0, after_na - before_na)
                    coerced_to_null += coerced
                    affected_cells += _count_series_changes(before_s, df[col])
                    if coerced > 0:
                        notes.append(f"'{col}': coerced {coerced} unparseable date(s) to NaT.")
                elif target_type == "boolean":
                    def _map_bool(v):
                        if _is_missing_scalar(v):
                            return pd.NA
                        k = str(v).strip().lower()
                        if k in BOOL_MAP:
                            return BOOL_MAP[k]
                        return pd.NA
                    df[col] = df[col].map(_map_bool).astype("boolean")
                    after_na = int(df[col].isna().sum())
                    coerced = max(0, after_na - before_na)
                    coerced_to_null += coerced
                    date_fmt_map.pop(col, None)
                    affected_cells += _count_series_changes(before_s, df[col])
                elif target_type == "string":
                    mask = df[col].notna()
                    df[col] = df[col].astype(object)
                    if mask.any():
                        df.loc[mask, col] = df.loc[mask, col].map(lambda v: str(_to_json_scalar(v, date_fmt_map.get(col))))
                    date_fmt_map.pop(col, None)
                    affected_cells += _count_series_changes(before_s, df[col])
            if not notes:
                notes.append(f"Cast {len(target_cols)} column(s) to {target_type}.")

        elif step_type == "auto_cast":
            cast_summary = []
            for col in target_cols:
                s = df[col]
                hint = _infer_hint(s)
                if not hint:
                    continue
                before_na = int(s.isna().sum())
                before_s = s.copy()
                if hint == "boolean":
                    def _map_b(v):
                        if _is_missing_scalar(v):
                            return pd.NA
                        k = str(v).strip().lower()
                        return BOOL_MAP[k] if k in BOOL_MAP else pd.NA
                    df[col] = s.map(_map_b).astype("boolean")
                elif hint == "numeric":
                    df[col] = pd.to_numeric(_strip_numeric_symbols(s), errors="coerce")
                elif hint == "datetime":
                    df[col] = _parse_datetime_series(s, dayfirst=False)
                    date_fmt_map[col] = "%Y-%m-%d"
                after_na = int(df[col].isna().sum())
                coerced_to_null += max(0, after_na - before_na)
                affected_cells += _count_series_changes(before_s, df[col])
                cast_summary.append(f"{col} -> {hint}")
            if cast_summary:
                notes.append("Auto-cast: " + ", ".join(cast_summary))
            else:
                notes.append("No additional columns needed automatic type casting.")

        elif step_type == "edit_cell":
            orig_idx_target = params.get("editOrigIndex")
            edit_col = params.get("editColumn", "")
            raw_new_val = params.get("editValue", None)
            if orig_idx_target is not None and edit_col in data_cols:
                mask = df[ORIG_IDX_COL] == int(orig_idx_target)
                if mask.any():
                    if raw_new_val is None:
                        if pd.api.types.is_integer_dtype(df[edit_col]):
                            df[edit_col] = df[edit_col].astype(float)
                        new_val_py = np.nan
                    elif pd.api.types.is_numeric_dtype(df[edit_col]) and not pd.api.types.is_bool_dtype(df[edit_col]):
                        try:
                            f_val = float(raw_new_val)
                            if pd.api.types.is_integer_dtype(df[edit_col]) and not f_val.is_integer():
                                df[edit_col] = df[edit_col].astype(float)
                            new_val_py = f_val
                        except Exception:
                            df[edit_col] = df[edit_col].astype(object)
                            new_val_py = str(raw_new_val)
                    elif pd.api.types.is_bool_dtype(df[edit_col]):
                        if isinstance(raw_new_val, bool):
                            new_val_py = raw_new_val
                        else:
                            k = str(raw_new_val).strip().lower()
                            if k in BOOL_MAP:
                                new_val_py = BOOL_MAP[k]
                            else:
                                df[edit_col] = df[edit_col].astype(object)
                                new_val_py = str(raw_new_val)
                    elif pd.api.types.is_datetime64_any_dtype(df[edit_col]):
                        parsed_dt = pd.to_datetime(str(raw_new_val), errors="coerce")
                        if pd.notna(parsed_dt):
                            new_val_py = parsed_dt
                        else:
                            df[edit_col] = df[edit_col].astype(object)
                            new_val_py = str(raw_new_val)
                    else:
                        new_val_py = str(raw_new_val)
                    df.loc[mask, edit_col] = new_val_py
                    affected_cells = int(mask.sum())
                    notes.append(f"Edited '{edit_col}' on row {int(orig_idx_target) + 1}.")
                else:
                    notes.append(f"Skipped edit: row {int(orig_idx_target) + 1} is no longer present.")
            else:
                notes.append(f"Skipped edit: column '{edit_col}' not found.")

        elif step_type == "delete_row":
            orig_idx_target = params.get("editOrigIndex")
            if orig_idx_target is not None:
                df = df[df[ORIG_IDX_COL] != int(orig_idx_target)]
                removed = rows_before - int(len(df))
                notes.append(f"Deleted {removed} row(s) (orig #{int(orig_idx_target) + 1}).")

        elif step_type == "add_row":
            row_values = params.get("newRowValues") or {}
            next_idx = int(len(df_orig))
            if len(df) > 0:
                max_cur = int(df[ORIG_IDX_COL].max())
                if max_cur >= next_idx:
                    next_idx = max_cur + 1
            new_row = {ORIG_IDX_COL: next_idx}
            for col in data_cols:
                rv = row_values.get(col, None)
                if rv is None or rv == "":
                    if pd.api.types.is_integer_dtype(df[col]):
                        df[col] = df[col].astype(float)
                    new_row[col] = np.nan
                elif pd.api.types.is_numeric_dtype(df[col]) and not pd.api.types.is_bool_dtype(df[col]):
                    try:
                        f_val = float(rv)
                        if pd.api.types.is_integer_dtype(df[col]) and not f_val.is_integer():
                            df[col] = df[col].astype(float)
                        new_row[col] = f_val
                    except Exception:
                        df[col] = df[col].astype(object)
                        new_row[col] = str(rv)
                elif pd.api.types.is_bool_dtype(df[col]):
                    if isinstance(rv, bool):
                        new_row[col] = rv
                    else:
                        k = str(rv).strip().lower()
                        if k in BOOL_MAP:
                            new_row[col] = BOOL_MAP[k]
                        else:
                            df[col] = df[col].astype(object)
                            new_row[col] = str(rv)
                elif pd.api.types.is_datetime64_any_dtype(df[col]):
                    parsed_dt = pd.to_datetime(str(rv), errors="coerce")
                    if pd.notna(parsed_dt):
                        new_row[col] = parsed_dt
                    else:
                        df[col] = df[col].astype(object)
                        new_row[col] = str(rv)
                else:
                    new_row[col] = rv
            new_df = pd.DataFrame([new_row], columns=df.columns)
            df = pd.concat([df, new_df], ignore_index=True)
            affected_cells = len(data_cols)
            notes.append(f"Added 1 new row (orig #{next_idx + 1}).")

        step_logs.append({
            "stepId": step_id,
            "label": label,
            "rowsBefore": rows_before,
            "rowsAfter": int(len(df)),
            "affectedCells": int(affected_cells),
            "coercedToNull": int(coerced_to_null),
            "notes": notes,
        })

    final_cols = [c for c in df.columns if c != ORIG_IDX_COL]
    cleaned_metrics = _compute_metrics(df)
    dtypes = {c: str(df[c].dtype) for c in final_cols}
    column_stats = _compute_column_stats(df, date_fmt_map)

    row_orig_indices = [int(x) for x in df[ORIG_IDX_COL].tolist()]
    surviving_set = set(row_orig_indices)
    dropped_orig_indices = [i for i in range(len(df_orig)) if i not in surviving_set]

    # Build serialized rows & exact changed cell count vs original dataset
    changed_cell_count = 0
    serialized_rows = []
    orig_records = df_orig.to_dict(orient="records") if len(df_orig) > 0 else []

    for row_idx_pos, (_, r) in enumerate(df.iterrows()):
        orig_i = row_orig_indices[row_idx_pos]
        orig_row = orig_records[orig_i] if orig_i < len(orig_records) else {}
        out_row = {}
        for col in final_cols:
            new_val = _to_json_scalar(r[col], date_fmt_map.get(col))
            out_row[col] = new_val
            orig_col_name = renamed_map.get(col, col)
            raw_val = _to_json_scalar(orig_row.get(orig_col_name))
            if (new_val is None) != (raw_val is None):
                changed_cell_count += 1
            elif new_val is not None and raw_val is not None and str(new_val) != str(raw_val):
                changed_cell_count += 1
        serialized_rows.append(out_row)

    elapsed_ms = int((time.time() - t0) * 1000)

    return json.dumps({
        "columns": final_cols,
        "rows": serialized_rows,
        "rowOrigIndices": row_orig_indices,
        "dtypes": dtypes,
        "columnStats": column_stats,
        "originalMetrics": original_metrics,
        "cleanedMetrics": cleaned_metrics,
        "stepLogs": step_logs,
        "renamedMap": renamed_map,
        "droppedOrigIndices": dropped_orig_indices,
        "changedCellCount": changed_cell_count,
        "executionMs": elapsed_ms,
    })

def export_cleaned_csv(payload_json):
    payload = json.loads(payload_json)
    columns = payload.get("columns", [])
    rows = payload.get("rows", [])
    protect = bool(payload.get("protectFormulas", True))
    df = pd.DataFrame(rows, columns=columns)
    if protect:
        for col in df.columns:
            def _guard(v):
                if _is_missing_scalar(v):
                    return v
                if isinstance(v, str) and len(v) > 0 and v[0] in ("=", "+", "-", "@", "\\t", "\\r"):
                    return "'" + v
                return v
            df[col] = df[col].map(_guard)
    return df.to_csv(index=False)
`;

const WORKER_BOOTSTRAP_SCRIPT = `
let pyodide = null;

async function initPyodide(indexURL, coreScript) {
  try {
    self.postMessage({ type: 'status', status: 'loading-runtime', message: 'Downloading Python runtime (Pyodide)...' });
    importScripts(indexURL + 'pyodide.js');
    pyodide = await loadPyodide({ indexURL });
    self.postMessage({ type: 'status', status: 'loading-packages', message: 'Loading pandas and numpy packages...' });
    await pyodide.loadPackage(['pandas', 'numpy']);
    await pyodide.runPythonAsync(coreScript);
    self.postMessage({ type: 'ready' });
  } catch (err) {
    self.postMessage({ type: 'init-error', error: err && err.message ? err.message : String(err) });
  }
}

self.onmessage = async (event) => {
  const msg = event.data;
  if (msg.type === 'init') {
    await initPyodide(msg.indexURL, msg.coreScript);
    return;
  }
  if (!pyodide) {
    self.postMessage({ type: 'result', id: msg.id, error: 'Python runtime is not initialized yet.' });
    return;
  }
  try {
    if (msg.type === 'run_pipeline') {
      pyodide.globals.set('_payload_json', msg.payload);
      const resultJson = await pyodide.runPythonAsync('run_pipeline(_payload_json)');
      pyodide.globals.delete('_payload_json');
      self.postMessage({ type: 'result', id: msg.id, data: resultJson });
    } else if (msg.type === 'export_csv') {
      pyodide.globals.set('_csv_payload_json', msg.payload);
      const csvText = await pyodide.runPythonAsync('export_cleaned_csv(_csv_payload_json)');
      pyodide.globals.delete('_csv_payload_json');
      self.postMessage({ type: 'result', id: msg.id, data: csvText });
    }
  } catch (err) {
    self.postMessage({ type: 'result', id: msg.id, error: err && err.message ? err.message : String(err) });
  }
};
`;

type StatusCallback = (status: 'loading-runtime' | 'loading-packages' | 'ready' | 'error', message: string) => void;

interface PendingRequest {
  resolve: (value: string) => void;
  reject: (reason: Error) => void;
}

class PyodidePandasManager {
  private worker: Worker | null = null;
  private workerUrl: string | null = null;
  private readyPromise: Promise<void> | null = null;
  private isReady = false;
  private reqCounter = 0;
  private pending = new Map<number, PendingRequest>();
  private statusListeners = new Set<StatusCallback>();

  public subscribe(listener: StatusCallback): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private emit(status: 'loading-runtime' | 'loading-packages' | 'ready' | 'error', message: string): void {
    this.statusListeners.forEach((cb) => cb(status, message));
  }

  public getReadyState(): boolean {
    return this.isReady;
  }

  public init(): Promise<void> {
    if (this.isReady) return Promise.resolve();
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = new Promise<void>((resolve, reject) => {
      try {
        const blob = new Blob([WORKER_BOOTSTRAP_SCRIPT], { type: 'application/javascript' });
        this.workerUrl = URL.createObjectURL(blob);
        this.worker = new Worker(this.workerUrl);

        this.worker.onmessage = (event) => {
          const msg = event.data;
          if (msg.type === 'status') {
            this.emit(msg.status, msg.message);
          } else if (msg.type === 'ready') {
            this.isReady = true;
            this.emit('ready', 'Python Pandas ready');
            resolve();
          } else if (msg.type === 'init-error') {
            const errMsg = msg.error || 'Failed to initialize Pyodide';
            this.emit('error', errMsg);
            this.readyPromise = null;
            reject(new Error(errMsg));
          } else if (msg.type === 'result') {
            const entry = this.pending.get(msg.id);
            if (!entry) return;
            this.pending.delete(msg.id);
            if (msg.error) {
              entry.reject(new Error(msg.error));
            } else {
              entry.resolve(msg.data);
            }
          }
        };

        this.worker.onerror = (err) => {
          const message = err.message || 'Pyodide Web Worker failed to start.';
          this.emit('error', message);
          this.readyPromise = null;
          reject(new Error(message));
        };

        this.worker.postMessage({
          type: 'init',
          indexURL: PYODIDE_INDEX_URL,
          coreScript: PYTHON_CORE_SCRIPT,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to start Web Worker.';
        this.emit('error', message);
        this.readyPromise = null;
        reject(new Error(message));
      }
    });

    return this.readyPromise;
  }

  public retry(): Promise<void> {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    if (this.workerUrl) {
      URL.revokeObjectURL(this.workerUrl);
      this.workerUrl = null;
    }
    this.isReady = false;
    this.readyPromise = null;
    this.pending.forEach((p) => p.reject(new Error('Engine reset.')));
    this.pending.clear();
    return this.init();
  }

  public async runPipeline(
    columns: string[],
    rows: Record<string, string | number | boolean | null>[],
    steps: CleaningStep[],
  ): Promise<PipelineResult> {
    await this.init();
    const id = ++this.reqCounter;
    const payload = JSON.stringify({ columns, rows, steps });

    const resultJson = await new Promise<string>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker?.postMessage({ type: 'run_pipeline', id, payload });
    });

    return JSON.parse(resultJson) as PipelineResult;
  }

  public async exportCsv(
    columns: string[],
    rows: Record<string, string | number | boolean | null>[],
    protectFormulas: boolean,
  ): Promise<string> {
    await this.init();
    const id = ++this.reqCounter;
    const payload = JSON.stringify({ columns, rows, protectFormulas });

    return new Promise<string>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker?.postMessage({ type: 'export_csv', id, payload });
    });
  }
}

export const pyodideEngine = new PyodidePandasManager();
