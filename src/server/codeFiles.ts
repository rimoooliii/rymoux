// Which files count as code: shown under a reply that wrote them and opened in the code column. No Node APIs here: the
// page uses it too. The code column itself opens any text file, whatever its name.
export const codeFile = /\.(?:py|pyi|pyw|jl|r|m|f|for|f90|f95|f03|f08|c|h|cc|cpp|cxx|hh|hpp|cu|cs|java|kt|kts|scala|go|rs|swift|zig|js|mjs|cjs|jsx|ts|mts|cts|tsx|vue|svelte|css|scss|less|rb|php|pl|lua|dart|ex|exs|erl|hs|ml|clj|lisp|sh|bash|zsh|fish|ps1|bat|sql|toml|ya?ml|ini|cfg|cmake|gradle|nb|wl|asy|gp|gnu)$|(?:^|\/)(?:Makefile|Dockerfile|CMakeLists\.txt)$/i;
/** What a calculation leaves behind (not documents an agent writes). */
export const resultFile = /\.(?:csv|tsv|dat|npy|npz|h5|hdf5|mat|parquet|fits|json|xlsx|png|jpe?g|gif|webp|svg|pdf)$/i;
/** Files the code column cannot show: they open with their own app. */
export const opaqueFile = /\.(?:docx?|xlsx?|pptx?|key|pages|numbers|od[tsp]|rtf|epub|zip|gz|tar|7z|dmg|mp4|mov|m4v|mp3|wav|m4a|tiff|heic|npy|npz|h5|hdf5|mat|parquet|fits|pkl|bin)$/i;
/** Built or downloaded code is not something an agent wrote for the user. */
export const builtCode = /(?:^|\/)(?:dist|build|out|coverage|vendor|site-packages)\/|\.min\.(?:js|css)$/i;

/** Where conversations keep their own files in a working folder, and what all of them share there (see sessionFolder.ts). */
export const filesRoot = "rymoux-files", sharedFolder = filesRoot + "/shared";
