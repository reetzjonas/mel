/*
 * Shared by every label+field row (recipients, From, Subject). The border sits
 * on this wrapper, not on the input, so it can span the label too — but the
 * global focus ring (`:focus-visible` in index.css, outline 2px + 2px offset)
 * targets the input itself. Flush against the input's edge, that ring's own
 * edge crossed a border line and made it look broken right where a field was
 * focused — its *own* border below (fixed by `pb-1`) and, just as much, the
 * *previous* row's border immediately above with nothing but `pt-1` telling
 * them apart. Both paddings are that ring's footprint, symmetric, so every
 * border on either side of a row has room to stay a clean unbroken line.
 */
export const fieldRowClass = 'flex items-center gap-2 border-b border-line py-1'
