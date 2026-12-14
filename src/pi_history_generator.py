# =============================================================================
# STEP 3 - PI HISTORY GENERATOR
# =============================================================================
# Builds a per-investigator, per-year ledger of NIH funding from every annual
# project CSV in ``data/raw/nih_reporter/``. The ``PI_NAMEs`` column (one or
# more co-PIs separated by semicolons) is exploded into one row per person.
#
# A canonical match key (``LAST_FIRST_MIDDLEINITIAL``) is then computed for
# each row so that step 6 (``author_funding_matcher``) can join this ledger
# against retracted authors using strict, capitalisation-safe matching.
#
# Money is counted with the same rules as step 2 (:mod:`src.nih_merger`):
#   * each row gets its OWN amount (parent row -> TOTAL_COST, component row
#     -> TOTAL_COST_SUB_PROJECT; FY1985-1999 rows are linked one-to-one to the
#     PRJFUNDING file), never the grant's whole annual total;
#   * a person who is PI of the parent row of an award is credited with the
#     parent amount only - their own component rows of that award are already
#     included in it and are dropped;
#   * awards of other agencies listed in ExPORTER (AHRQ, CDC, FDA...) are
#     left out, so the ledger holds NIH funding only.
#
# Output columns (data/processed/MASTER_PI_History.csv), one row per person,
# grant and fiscal year:
#     Match_Key       str    Canonical "LAST_FIRST_MI" key
#     PI_NAME         str    Original PI name (uppercased, comma-separated)
#     Grant_ID        str    Core project number, e.g. "R01AG008179"
#     Fiscal_Year     int    Fiscal year of the grant slice
#     Funding_Amount  float  Money held by this person on this grant that year
# =============================================================================
import glob
import os
import re

import pandas as pd
from tqdm import tqdm

from src.config import BASE_DIR, NON_NIH_AGENCIES
from src.nih_merger import (attach_historical_costs, extract_core_id, is_subproject,
                            load_historical_costs, to_amount)

# Acceptable column names in upper case. The CSVs use slightly different
# names across fiscal years, so we accept any of the listed aliases.
TARGET_COLUMNS_UPPER = {
    "APPLICATION_ID", "SUBPROJECT_ID",                     # row keys (historical cost link)
    "ADMINISTERING_IC",                                    # agency or institute that runs the award
    "CORE_PROJECT_NUM", "PROJECT_NUM", "FULL_PROJECT_NUM",
    "TOTAL_COST", "TOTAL_COST_SUB_PROJECT",
    "PI_NAMES", "PI_NAME", "PRINCIPAL_INVESTIGATORS", "CONTACT_PI_PROJECT_LEADER",
}


def make_match_key(name):
    """Canonical "LAST_FIRST_MI" key from an ExPORTER name such as "KAPLAN, ADAM C"."""
    if pd.isna(name) or str(name).strip() == '' or str(name).strip().upper() == 'NAN':
        return None

    parts = str(name).split(',')
    if len(parts) >= 2:
        last = re.sub(r'[^A-Z]', '', parts[0].strip().upper())
        given_tokens = parts[1].strip().upper().split()

        if len(given_tokens) > 0:
            first = re.sub(r'[^A-Z]', '', given_tokens[0])
            mi = ""  # middle initial

            if len(given_tokens) > 1:
                middle_word = re.sub(r'[^A-Z]', '', given_tokens[1])
                # Pattern "A B" -> treat second token as full first name.
                if len(first) == 1 and len(middle_word) > 0:
                    first = f"{first}{middle_word}"
                elif len(middle_word) > 0:
                    # Otherwise keep just the middle initial.
                    mi = middle_word[0]

            return f"{last}_{first}_{mi}".strip('_')
        return last

    return re.sub(r'[^A-Z]', '', str(name).upper())


def generate_pi_history(
        input_folder=os.path.join(BASE_DIR, "data", "raw", "nih_reporter"),
        output_file=os.path.join(BASE_DIR, "data", "processed", "MASTER_PI_History.csv"),
):
    """Generate ``MASTER_PI_History.csv`` from the raw ExPORTER files."""
    print("Generating MASTER_PI_History from raw ExPORTER files...")

    search_pattern = os.path.join(input_folder, "RePORTER_PRJ_C_FY*.csv")
    prj_files = sorted(glob.glob(search_pattern))

    if not prj_files:
        print("[!] No raw files found in data/raw/nih_reporter.")
        return

    if os.path.exists(output_file):
        os.remove(output_file)

    first_file = True

    for prj_file in tqdm(prj_files, desc="Processing fiscal years"):
        match = re.search(r'FY(\d{4})', os.path.basename(prj_file))
        fiscal_year = int(match.group(1)) if match else 0

        # One fiscal year at a time: only the needed columns, read as text.
        rows = pd.read_csv(prj_file, dtype=str, encoding='latin1',
                           usecols=lambda c: c.strip().upper() in TARGET_COLUMNS_UPPER)
        rows.columns = rows.columns.str.strip()

        # Grant_ID = core project number (stable across years), as in earlier versions.
        id_col = next((c for c in ['CORE_PROJECT_NUM', 'PROJECT_NUM', 'FULL_PROJECT_NUM']
                       if c in rows.columns), None)
        pi_col = next((c for c in rows.columns
                       if c.upper() in ['PI_NAMES', 'PI_NAME', 'PRINCIPAL_INVESTIGATORS']), None)
        if not id_col or not pi_col:
            continue

        rows = rows.dropna(subset=[id_col, pi_col])                 # need a grant and a PI
        rows = rows[~rows['ADMINISTERING_IC'].isin(NON_NIH_AGENCIES)].copy()  # NIH awards only
        rows['Fiscal_Year'] = fiscal_year
        rows['Grant_ID'] = rows[id_col]
        rows['Cleaned_ID'] = rows[id_col].apply(extract_core_id)

        # FY1985-1999: each row receives the cost of ITS OWN funding row.
        funding_file = os.path.join(input_folder, f"RePORTER_PRJFUNDING_C_FY{fiscal_year}.csv")
        if 1985 <= fiscal_year <= 1999 and os.path.exists(funding_file):
            rows = attach_historical_costs(rows, load_historical_costs(funding_file))

        # Each row's own money: parent -> TOTAL_COST, component -> TOTAL_COST_SUB_PROJECT.
        rows['Is_Subproject'] = is_subproject(rows)
        rows['Funding_Amount'] = to_amount(rows['TOTAL_COST']).where(
            ~rows['Is_Subproject'], to_amount(rows['TOTAL_COST_SUB_PROJECT']))

        # Strip the "(contact)" suffix that PI name lists carry, then split on
        # ";" to one row per PI.
        rows['PI_NAMEs_clean'] = rows[pi_col].astype(str).str.replace(
            r'\(contact\)', '', regex=True, flags=re.IGNORECASE,
        )
        rows = rows.assign(PI_NAME=rows['PI_NAMEs_clean'].str.split(';')).explode('PI_NAME')
        rows['PI_NAME'] = rows['PI_NAME'].str.strip().str.upper()
        rows['Match_Key'] = rows['PI_NAME'].apply(make_match_key)
        rows = rows.dropna(subset=['Match_Key'])

        # A PI of the parent row already holds the whole award (components
        # included): drop that same person's component rows of the award.
        parent_holders = (rows.loc[~rows['Is_Subproject'], ['Match_Key', 'FULL_PROJECT_NUM']]
                          .drop_duplicates()
                          .assign(Holds_Parent=True))
        rows = rows.merge(parent_holders, on=['Match_Key', 'FULL_PROJECT_NUM'], how='left')
        rows = rows[~(rows['Is_Subproject'] & rows['Holds_Parent'].eq(True))]

        # One row per person, grant and fiscal year (sums base award + supplements).
        ledger = (rows.groupby(['Match_Key', 'Grant_ID', 'Fiscal_Year'], as_index=False)
                  .agg(PI_NAME=('PI_NAME', 'first'), Funding_Amount=('Funding_Amount', 'sum')))

        ledger[['Match_Key', 'PI_NAME', 'Grant_ID', 'Fiscal_Year', 'Funding_Amount']].to_csv(
            output_file, mode='a', index=False, header=first_file)
        first_file = False

    print(f"Master PI History written to: {output_file}")


if __name__ == "__main__":
    generate_pi_history()
