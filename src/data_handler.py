# =============================================================================
# DATA HANDLING - INPUT FILTERING AND OUTPUT EXPORT
# =============================================================================
# Loads the Retraction Watch CSV produced by :mod:`src.downloader`,
# applies the project's three filtering rules to keep only the rows that
# are in scope for the analysis, and provides a small symmetric helper
# for writing the final dataframe back to disk.
# =============================================================================
import os
import re

import pandas as pd

# Number of articles removed by each scope rule, quoted in the manuscript's Methods.
EXCLUSION_COUNTS_FILE = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),   # repository root
    "data", "processed", "exclusion_counts.csv",
)

# Retraction Watch labels for mistakes of the journal or publisher rather than
# of the authors. The names must match Retraction Watch's current vocabulary:
# ``warn_about_renamed_labels`` reports any that no longer appear in the data.
_PUBLISHER_ERROR_REASONS = {
    "Error by Journal/Publisher",
    "Duplication of Content through Error by Journal/Publisher",
    "Withdrawn as Out of Date",
}

# Labels that describe the notice itself and say nothing about what went wrong.
# They are ignored when deciding whether a retraction was the publisher's fault.
_ADMINISTRATIVE_REASONS = {
    "Date of Article and/or Notice Unknown",
    "Notice - Limited or No Information",
    "Removed",
    "Temporary Removal",
    "Upgrade/Update of Prior Notice(s)",
}

# Labels that may come with a journal error but do not point to any fault of the authors.
# On their own they do not exclude an article: only next to a journal or publisher error.
_NO_AUTHOR_FAULT_REASONS = {
    "Withdrawn to Publish in Different Journal",
    "Miscommunication with/by Third Party",
}

# The article was corrected and republished, so the work remains valid.
_RETRACT_AND_REPLACE = "Retract and Replace"


def _split_reasons(reason_str):
    """Turn "Error in Data;Removed;" into {"Error in Data", "Removed"}."""
    return {r.strip() for r in re.split(r'[;+]', str(reason_str)) if r.strip()}


def _is_valid_reason(reason_str):
    """Return False for retractions that are outside the scope of the analysis.

    Two kinds are out of scope: articles that were retracted and replaced, and
    retractions caused only by the journal or publisher. NaN is considered
    valid (we keep rows with no reason listed).
    """
    if pd.isna(reason_str):
        return True

    reasons = _split_reasons(reason_str)
    if _RETRACT_AND_REPLACE in reasons:                   # corrected and republished
        return False

    causes = reasons - _ADMINISTRATIVE_REASONS - _NO_AUTHOR_FAULT_REASONS   # what went wrong
    publisher_only = bool(causes) and causes <= _PUBLISHER_ERROR_REASONS
    return not publisher_only                             # publisher's fault alone -> out


def warn_about_renamed_labels(reasons):
    """Report exclusion labels that Retraction Watch no longer uses.

    An exclusion rule whose label was renamed stops working without any error,
    so a missing label is printed in the log instead of passing unnoticed.
    """
    in_use = set().union(*reasons.dropna().map(_split_reasons))      # every label in the data
    rules = _PUBLISHER_ERROR_REASONS | _NO_AUTHOR_FAULT_REASONS | {_RETRACT_AND_REPLACE}
    for label in sorted(rules - in_use):
        print(f"[!] Exclusion label not found in Retraction Watch (renamed?): {label}")


def load_and_filter_data(input_file):
    """Load Retraction Watch and apply the three project-level filters.

    1. Country contains "United States" (case-insensitive substring match).
    2. ``RetractionNature`` equals exactly ``"Retraction"``.
    3. ``Reason`` is neither "Retract and Replace" nor only publisher errors.

    Three output columns are initialised to ``"Pending"`` so that the
    downstream pipeline can detect rows that have not yet been processed.
    """
    print("1. Loading and filtering dataset...")

    df = pd.read_csv(input_file)
    warn_about_renamed_labels(df['Reason'])     # exclusion rules must match the current labels

    # 1. Country filter (case-insensitive substring).
    us_studies = df[
        df['Country'].astype(str).str.contains(
            "United States", case=False, na=False,
        )
    ].copy()

    # 2. Keep only retractions (drop expressions of concern, corrections, etc.).
    us_studies = us_studies[us_studies['RetractionNature'] == 'Retraction']

    # 3. Drop retract-and-replace articles and retractions due only to the publisher.
    reasons = us_studies['Reason'].apply(_split_reasons)                     # set of labels per row
    retract_replace = reasons.apply(lambda r: _RETRACT_AND_REPLACE in r)     # corrected and republished
    valid = us_studies['Reason'].apply(_is_valid_reason)                     # in scope
    save_exclusion_counts({
        "us_retractions":       len(us_studies),                             # before rule 3
        "retract_and_replace":  int(retract_replace.sum()),
        "publisher_error_only": int((~valid & ~retract_replace).sum()),      # the other exclusion
        "kept":                 int(valid.sum()),
    })
    us_studies = us_studies[valid]

    print(
        f"   Isolated {len(us_studies)} valid retraction records "
        "affiliated with the United States."
    )

    # Sentinel placeholders so step 1 (PubMed fetch) can detect unprocessed rows.
    us_studies['PubMed_ID'] = "Pending"
    us_studies['Study_Design'] = "Pending"
    us_studies['Funding_Info'] = "Pending"

    return us_studies


def save_exclusion_counts(counts):
    """Write how many U.S. retractions each scope rule removed (one row per rule)."""
    pd.DataFrame({"rule": list(counts), "n": list(counts.values())}).to_csv(
        EXCLUSION_COUNTS_FILE, index=False,
    )


def save_data(df, output_file):
    """Write the enriched dataframe to ``output_file`` without the index."""
    print(f"\n3. Exporting processed DataFrame to {output_file}...")
    df.to_csv(output_file, index=False)
