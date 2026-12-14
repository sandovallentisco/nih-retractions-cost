-- =============================================================================
-- Marks revised text in the manuscripts.
-- In the .qmd files, text changed during the revision is written [like this]{.rev}.
--   Clean version:   quarto render preprint.qmd --to docx
--   Changes in red:  quarto render preprint.qmd --to docx -M show-changes:true -o preprint_cambios.docx
-- =============================================================================
local show_changes = false   -- clean version unless show-changes is true

-- First pass: read the option from the document's metadata.
local function read_option(meta)
  local option = meta["show-changes"]                                   -- nil when not set
  show_changes = option ~= nil and pandoc.utils.stringify(option) == "true"
end

-- Second pass: visit every [text]{.rev}.
local function mark_change(span)
  if not span.classes:includes("rev") then return nil end               -- leave any other span alone
  if not show_changes then return span.content end                      -- clean: keep the text, drop the mark
  if FORMAT:match("docx") then                                          -- Word: red style of the reference file
    return pandoc.Span(span.content, { ["custom-style"] = "Changed Text" })
  elseif FORMAT:match("latex") then                                     -- PDF: red with xcolor
    local red = pandoc.List({ pandoc.RawInline("latex", "\\textcolor{red}{") })
    red:extend(span.content)                                            -- the changed text itself
    red:insert(pandoc.RawInline("latex", "}"))                          -- close \textcolor
    return red
  end
  return pandoc.Span(span.content, { style = "color: #d00000" })        -- HTML: red with CSS
end

return { { Meta = read_option }, { Span = mark_change } }               -- run the two passes in order
