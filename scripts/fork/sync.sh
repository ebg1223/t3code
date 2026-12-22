#!/usr/bin/env bash
# Daily sync with T3. FORK.md, "Daily sync", says how to use the report.
#
#   sync.sh                  mirror main, rebuild fork-next, print the report
#   sync.sh push-next        push fork-next after its conflicts are resolved and committed
#   sync.sh reviewed <sha>   record how far T3's commits have been reviewed
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
next=${FORK_NEXT_DIR:-$(dirname "$root")/t3code-fork-next}
origin_repo=$(git -C "$root" remote get-url origin | sed -E 's#^.*github\.com[:/]##; s#\.git$##')
reviewed_ref=refs/fork/reviewed
cd "$root"

push_next() {
  if git -C "$next" rev-parse -q --verify MERGE_HEAD >/dev/null; then
    echo "fork-next still has an uncommitted merge in $next." >&2
    exit 1
  fi
  if [[ "$(git -C "$next" branch --show-current)" != fork-next ]]; then
    echo "$next is not on fork-next." >&2
    exit 1
  fi
  git -C "$next" push --quiet --force origin fork-next:fork-next
  echo "Pushed fork-next at $(git -C "$next" rev-parse --short HEAD)."
}

case "${1:-sync}" in
  push-next)
    push_next
    exit
    ;;
  reviewed)
    sha=$(git rev-parse --verify "${2:?Pass the reviewed commit}^{commit}")
    git merge-base --is-ancestor "$sha" refs/remotes/upstream/main
    git update-ref "$reviewed_ref" "$sha"
    echo "Reviewed through $(git rev-parse --short "$sha")."
    exit
    ;;
  sync) ;;
  *)
    sed -n '2,7p' "${BASH_SOURCE[0]}" >&2
    exit 2
    ;;
esac

git fetch --quiet upstream '+refs/heads/main:refs/remotes/upstream/main' 'refs/tags/v*:refs/tags/v*'
git fetch --quiet origin '+refs/heads/*:refs/remotes/origin/*'
head=$(git rev-parse refs/remotes/upstream/main)

echo "## Mirror"
# No force: a main that is not an ancestor of T3's is refused here.
git push --quiet origin "$head:refs/heads/main"
echo "main is at $(git rev-parse --short "$head")."
mapfile -t missing < <(
  comm -13 \
    <(git ls-remote --tags origin 'v*' | sed -nE 's#.*refs/tags/(v[0-9]+\.[0-9]+\.[0-9]+)$#\1#p' | sort) \
    <(git tag --list 'v*' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort)
)
if ((${#missing[@]})); then
  git push --quiet origin "${missing[@]/#/refs/tags/}"
  echo "Copied ${#missing[@]} stable tag(s)."
fi
gh api "repos/$origin_repo/actions/workflows" --paginate \
  --jq '.workflows[] | select(.state == "active" and .path != ".github/workflows/fork.yml") | "\(.id) \(.path)"' |
  while read -r id path; do
    gh api --silent -X PUT "repos/$origin_repo/actions/workflows/$id/disable"
    echo "Disabled $path."
  done

echo
echo "## New stable"
stable=$(git tag --list 'v*' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1)
if git merge-base --is-ancestor "$stable" refs/remotes/origin/fork; then
  echo "None. fork already has $stable."
else
  echo "$stable is out and fork does not have it."
fi

echo
echo "## fork-next"
# This worktree is throwaway, so an unfinished merge from an earlier run is dropped.
if [[ ! -e "$next/.git" ]]; then
  git worktree add --quiet --detach "$next" refs/remotes/origin/fork
fi
git -C "$next" reset --quiet --hard
git -C "$next" checkout --quiet -B fork-next refs/remotes/origin/fork
rerere=(-c rerere.enabled=true -c rerere.autoupdate=true)
if git -C "$next" "${rerere[@]}" merge --quiet --no-edit "$head" >/dev/null 2>&1; then
  push_next
else
  conflicts=$(git -C "$next" diff --name-only --diff-filter=U)
  if [[ -n "$conflicts" ]]; then
    echo "Conflicts to resolve in $next:"
    sed 's/^/- /' <<<"$conflicts"
  elif git -C "$next" rev-parse -q --verify MERGE_HEAD >/dev/null; then
    git -C "$next" "${rerere[@]}" commit --quiet --no-edit
    echo "Earlier conflict resolutions were reused."
    push_next
  else
    echo "The merge failed without conflicts. Run it by hand in $next." >&2
    exit 1
  fi
fi

echo
echo "## Commits to review"
from=$(git rev-parse -q --verify "$reviewed_ref" || git rev-parse "v$(<scripts/fork/stable-version)^{commit}")
mapfile -t paths < <(
  {
    grep -v '^$' scripts/fork/watch-paths
    # Files of T3's that we edited; files we added cannot appear in T3's history.
    git diff --name-only --diff-filter=MD "$(git merge-base refs/remotes/origin/fork "$head")" refs/remotes/origin/fork
  } | sort -u
)
echo "$(git rev-list --count "$from..$head") commits in $(git rev-parse --short "$from")..$(git rev-parse --short "$head"). These touch our paths:"
git log --no-merges --format='- %h %cs %s' "$from..$head" -- "${paths[@]}"
echo
echo "When done: scripts/fork/sync.sh reviewed $head"
