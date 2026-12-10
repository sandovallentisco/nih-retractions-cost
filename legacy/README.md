# Legacy

`shiny_app/app.R` is the Shiny dashboard that was published at
<https://sandovallentisco.shinyapps.io/nih-retractions/> until December 2026.
It is kept only for reference and is **no longer maintained**: its cost formula
(sum of grant awards divided by the sum of their publications) and its McNemar
summary predate the corrections described in the supplementary materials.

The dashboard is now the static site in `site/`, published with GitHub Pages at
<https://sandovallentisco.github.io/nih-retractions-cost/>. Its numbers are
computed by `R/analysis.R`, the same code as the manuscript.

The old shinyapps.io address now serves the small redirect app in
`shiny_redirect/` (deployed once, manually, with `deploy_shiny.R`).
