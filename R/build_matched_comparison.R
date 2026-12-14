# =============================================================================
# COMPARISON OF THE AUTHORS OF RETRACTED ARTICLES WITH OTHER NIH INVESTIGATORS
# (data/processed/author_matched_comparison.csv)
# -----------------------------------------------------------------------------
# NIH funding can end for reasons unrelated to a retraction (a grant expires, the
# investigator retires...). To see how much of the decline is expected, each author who
# had NIH funding before the retraction is compared with ALL the NIH investigators without
# retracted articles who, in the same calendar years:
#   (a) were funded in the same years of the 3-year window before the retraction,
#   (b) received a similar mean annual amount (within 25%), and
#   (c) had a similar time since their first NIH award.
# Two groups of authors are compared, each with its own comparable investigators:
#   "First/last"  the cohort of the main analysis (R/analysis.R)
#   "Middle"      investigators who appear only as middle authors of retracted articles
#
# Run from the project root, after build_collision_flags.R:
#   Rscript R/build_matched_comparison.R
# Inputs:  data/processed/MASTER_PI_History.csv        (yearly funding of every NIH investigator)
#          data/raw/nih_reporter/RePORTER_PRJ_C_FY*.csv (names and PI_IDS)
#          data/raw/retraction_watch/retraction_watch.csv (authors of every retracted article)
# Output:  one row per author, without names.
# =============================================================================
source("R/analysis.R")                       # cohort of the main analysis, CPI and study years
library(data.table, include.only = "fread")  # fast reading of the large files

out_file <- file.path(data_dir, "author_matched_comparison.csv")  # read by R/analysis.R
if (!file.exists(file.path(data_dir, "MASTER_PI_History.csv"))) { # written by pipeline step 3
  cat("MASTER_PI_History.csv not found: the previous comparison is kept.\n")
  quit(save = "no")
}

# --- 1. Names -------------------------------------------------------------------------
# Key "LAST_FIRST_MIDDLEINITIAL" of an author written as "First Middle Last". Same rule as
# src/author_funding_matcher.py, so the keys can be joined with MASTER_PI_History.
letters_only <- function(x) str_remove_all(x, "[^A-Z]")           # drop dots, hyphens, accents...
author_key <- function(name) {
  words  <- str_split(str_squish(str_to_upper(name)), " ")        # "Ana B Lee" -> "ANA" "B" "LEE"
  first  <- letters_only(map_chr(words, 1))                       # first word
  last   <- letters_only(map_chr(words, \(w) w[length(w)]))       # last word
  middle <- letters_only(map_chr(words, \(w) if (length(w) > 2) w[2] else ""))  # second of 3+ words
  merged <- nchar(first) == 1 & nchar(middle) > 0                 # "A Bea Lee": first name is "ABEA"
  key    <- str_c(last, "_", if_else(merged, str_c(first, middle), first), "_",
                  if_else(merged, "", str_sub(middle, 1, 1)))     # paste the three parts
  if_else(lengths(words) > 1, str_remove_all(key, "^_+|_+$"), NA_character_)  # one word is not a name
}

# Every author of every U.S. retracted article, with the position in the author list.
article_authors <- df_papers %>%
  select(Record_ID, Retraction_Year, Author) %>%
  separate_longer_delim(Author, delim = ";") %>%                  # one row per article and author
  mutate(Author = str_squish(Author)) %>%
  filter(Author != "") %>%                                        # the list ends with ";"
  mutate(first_or_last = row_number() %in% c(1, n()), .by = Record_ID) %>%  # position in the list
  mutate(key = author_key(Author)) %>%
  filter(!is.na(key))

# Authors who are never first or last in any of these articles.
middle_authors <- article_authors %>%
  summarise(only_middle           = !any(first_or_last),          # always in between
            First_Retraction_Year = min(Retraction_Year),         # year 0 of this author
            Num_Retractions       = n_distinct(Record_ID),        # number of retracted articles
            .by = key) %>%
  filter(only_middle)

# Names of the authors of ANY retracted article (all countries): never used as comparable.
all_retractions <- fread("data/raw/retraction_watch/retraction_watch.csv",
                         select = c("Author", "RetractionNature"), encoding = "Latin-1") %>%
  as_tibble() %>%
  filter(RetractionNature == "Retraction") %>%                    # no corrections or concerns
  separate_longer_delim(Author, delim = ";") %>%                  # one row per author
  distinct(Author)
retracted_keys <- union(article_authors$key, author_key(all_retractions$Author))

# --- 2. NIH investigators whose name belongs to ONE person ------------------------------
pi_history <- fread(file.path(data_dir, "MASTER_PI_History.csv")) %>%
  as_tibble() %>%
  filter(!is.na(Match_Key), Match_Key != "")                      # rows with a usable name

project_files <- list.files("data/raw/nih_reporter", "^RePORTER_PRJ_C_FY.*csv$", full.names = TRUE)
read_names <- function(file) {                                    # names and PI_IDs of one fiscal year
  fread(file, select = c("PI_NAMEs", "PI_IDS"), colClasses = "character",
        encoding = "Latin-1", showProgress = FALSE) %>%
    as_tibble() %>%
    distinct() %>%
    mutate(across(everything(), \(x) x %>%
                    str_remove_all(regex("\\(contact\\)", ignore_case = TRUE)) %>%  # marker of the contact PI
                    str_remove(";\\s*$"))) %>%                     # closing ";"
    filter(str_count(PI_NAMEs, ";") == str_count(PI_IDS, ";")) %>%  # same number of names and IDs
    separate_longer_delim(c(PI_NAMEs, PI_IDS), delim = ";") %>%   # one row per person
    transmute(PI_NAME = str_to_upper(str_squish(PI_NAMEs)), PI_ID = str_squish(PI_IDS)) %>%
    filter(PI_NAME != "", PI_ID != "") %>%
    distinct()
}
unique_names <- map(project_files, read_names) %>%
  list_rbind() %>%
  distinct() %>%                                                  # each (name, person) once
  inner_join(distinct(pi_history, PI_NAME = str_squish(PI_NAME), key = Match_Key),
             by = "PI_NAME", relationship = "many-to-many") %>%   # name -> key
  summarise(n_people = n_distinct(PI_ID), .by = key) %>%          # people behind each key
  filter(n_people == 1) %>%                                       # a single investigator
  pull(key)

# --- 3. Yearly funding (cpi_year dollars) of each group ------------------------------------
nih_person_years <- pi_history %>%
  filter(Match_Key %in% unique_names, Funding_Amount > 0) %>%     # identifiable, with dollars
  left_join(cpi_lookup, by = "Fiscal_Year") %>%                   # CPI of the fiscal year
  summarise(Funding = sum(Funding_Amount * Inflation_Multiplier), # all grants of that year
            .by = c(Match_Key, Fiscal_Year)) %>%
  rename(person = Match_Key)

pool_years   <- nih_person_years %>% filter(!person %in% retracted_keys)  # comparable investigators
middle_years <- nih_person_years %>% filter(person %in% middle_authors$key)  # middle authors
first_last_years <- df_authors_cohort %>%                         # main cohort, names already corrected
  filter(active) %>%
  summarise(Funding = sum(Funding_Adjusted), .by = c(Original_Author_Name, Fiscal_Year)) %>%
  rename(person = Original_Author_Name)

# Retraction year and number of retracted articles of each author.
first_last_info <- df_authors_cohort %>%
  distinct(person = Original_Author_Name, First_Retraction_Year, Num_Retractions)
middle_info <- middle_authors %>%
  filter(between(First_Retraction_Year, earliest_retraction_year, retraction_cutoff_year)) %>%  # observable
  select(person = key, First_Retraction_Year, Num_Retractions)

# --- 4. Matching ------------------------------------------------------------------------------
# Funding of each person around year `y`, keeping those funded in the 3 years before it.
around_year <- function(person_years, y) {
  first_award <- person_years %>%
    summarise(first_year = min(Fiscal_Year), .by = person)        # first year with NIH dollars
  person_years %>%
    filter(between(Fiscal_Year, y - 3, y + 3), Fiscal_Year != y) %>%  # both windows, without year 0
    mutate(before = Fiscal_Year < y,                              # TRUE in the window before
           code   = if_else(before, 2^(y - Fiscal_Year), 0)) %>%  # 2, 4 and 8 for years -1, -2 and -3
    summarise(pattern = sum(code),                                # which of the 3 years were funded
              pre     = sum(Funding * before) / 3,                # mean dollars per year before
              post    = sum(Funding * !before) / 3,               # ...and after
              .by = person) %>%
    filter(pre > 0) %>%                                           # only they can lose the funding
    left_join(first_award, by = "person") %>%
    mutate(career = cut(y - first_year, c(0, 5, 10, 15, 20, Inf)))  # years since the first award
}

# Compares the authors whose first retraction was in year `y` with their comparable investigators.
match_year <- function(y, author_years, author_info) {
  retracted_that_year <- author_info$person[author_info$First_Retraction_Year == y]
  if (!any(retracted_that_year %in% author_years$person)) return(NULL)  # none with NIH dollars
  authors <- around_year(filter(author_years, person %in% retracted_that_year), y)
  pool <- around_year(pool_years, y) %>%
    select(pattern, career, pool_pre = pre, pool_post = post)     # names are no longer needed
  authors %>%
    inner_join(pool, by = c("pattern", "career"), relationship = "many-to-many") %>%  # (a) and (c)
    filter(between(pool_pre / pre, 1 / 1.25, 1.25)) %>%           # (b) similar amount
    summarise(N_Comparable      = n(),                            # comparable investigators found
              Comparable_Pre    = mean(pool_pre),                 # their mean funding before
              Comparable_Post   = mean(pool_post),                # ...and after
              Comparable_Funded = mean(pool_post > 0),            # share still funded after
              .by = c(person, pre, post))
}

compare_group <- function(group, author_years, author_info) {
  map(sort(unique(author_info$First_Retraction_Year)),            # one retraction year at a time
      \(y) match_year(y, author_years, author_info)) %>%
    list_rbind() %>%
    filter(N_Comparable >= 3) %>%                                 # at least 3 comparable investigators
    left_join(author_info, by = "person") %>%
    transmute(Group = group, First_Retraction_Year, Num_Retractions,
              Funding_Pre = round(pre), Funding_Post = round(post), N_Comparable,
              Comparable_Pre = round(Comparable_Pre), Comparable_Post = round(Comparable_Post),
              Comparable_Funded = round(Comparable_Funded, 4))    # the author's name is not saved
}

bind_rows(compare_group("First/last", first_last_years, first_last_info),
          compare_group("Middle",     middle_years,     middle_info)) %>%
  arrange(Group, First_Retraction_Year, Num_Retractions, Funding_Pre, Funding_Post) %>%  # stable order
  write_csv(out_file)
cat("Wrote", out_file, "\n")
