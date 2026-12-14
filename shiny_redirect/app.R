# =============================================================================
# Redirect page for the old shinyapps.io address
# -----------------------------------------------------------------------------
# The dashboard moved to GitHub Pages. This tiny app keeps the old link that is
# printed in the medRxiv preprint working: it sends visitors to the new address.
# Deployed once, manually, with deploy_shiny.R (it needs no data).
# =============================================================================
library(shiny)

new_url <- "https://sandovallentisco.github.io/nih-retractions-cost/"   # the living dashboard

ui <- fluidPage(
  tags$head(
    tags$meta(`http-equiv` = "refresh", content = paste0("0; url=", new_url)),  # redirect at once
    tags$title("The NIH retractions dashboard has moved")
  ),
  tags$div(
    style = "max-width: 560px; margin: 80px auto; font-family: system-ui, sans-serif; line-height: 1.6;",
    tags$h2("The dashboard has moved"),
    tags$p("The NIH Funding Behind Retracted Articles dashboard is now at:"),
    tags$p(tags$a(href = new_url, new_url))
  )
)

server <- function(input, output, session) {}   # nothing to compute

shinyApp(ui, server)
