# Set up the repository, once

Every step before the push can be done on the empty repository, so that the first run
finds all it needs. A part that is not set up is skipped with a notice and does not
fail the run. These calls come from the GitHub documentation linked below. No
test runs them, so look at the result of each one.

```sh
R=walkthru-earth/opensensor-registry
```

1. **The repository and the team of code owners.** `.github/CODEOWNERS` names the team
   `maintainers`. GitHub ignores a team that does not exist or has no write access [1].

   ```sh
   gh repo create "$R" --public
   gh api -X POST orgs/walkthru-earth/teams -f name=maintainers -f privacy=closed
   gh api -X PUT orgs/walkthru-earth/teams/maintainers/memberships/<login>
   gh api -X PUT "orgs/walkthru-earth/teams/maintainers/repos/$R" -f permission=push
   ```

2. **Approval for runs from forks**, for everyone outside the organization [2].

   ```sh
   gh api -X PUT "repos/$R/actions/permissions/fork-pr-contributor-approval" \
     -f approval_policy=all_external_contributors
   ```

3. **The two environments**, each for `main` only [3]. A run that names a missing
   environment creates it without that limit, so do this first.

   ```sh
   for E in github-pages catalog; do
     gh api -X PUT "repos/$R/environments/$E" --input - <<'JSON'
   {"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
   JSON
     gh api -X POST "repos/$R/environments/$E/deployment-branch-policies" -f name=main -f type=branch
   done
   ```

4. **Pages from GitHub Actions, on a host name of its own** [4]. If GitHub refuses this
   on the empty repository, do steps 4 and 5 after the push and start the workflow by hand.

   ```sh
   gh api -X POST "repos/$R/pages" -f build_type=workflow
   gh api -X PUT "repos/$R/pages" -f cname=<host>
   ```

   Set the DNS record of the host, and when its certificate is ready
   `gh api -X PUT "repos/$R/pages" -F https_enforced=true`. Use a host that serves
   nothing else. The form keeps the sign in token in the browser storage of its origin,
   and every page on that origin can read it. So the host comes **before** the sign in
   of the form. The network pages are on the same origin, so their policy allows no script.
5. **`SITE_URL`**, the https address of the site without a file name. It also switches
   publishing on, so set it last.

   ```sh
   gh variable set SITE_URL -R "$R" -b https://<host>
   ```

6. **Push `main`.** The push holds entries, so it starts the first run.
7. **Protect `main`** [5]. It asks for a pull request, one review, the review of a code
   owner and the check `Entries`. The last push needs the approval of someone else than
   the person who pushed it, also on the branch of a bot. 15368 is the app GitHub Actions, so no other app can
   report that check. Nobody can approve their own pull request, so an organization
   admin may merge one without a review.

   ```sh
   gh api -X POST "repos/$R/rulesets" --input - <<'JSON'
   {
     "name": "main", "target": "branch", "enforcement": "active",
     "bypass_actors": [{"actor_type": "OrganizationAdmin", "bypass_mode": "pull_request"}],
     "conditions": {"ref_name": {"include": ["~DEFAULT_BRANCH"], "exclude": []}},
     "rules": [
       {"type": "deletion"},
       {"type": "non_fast_forward"},
       {"type": "pull_request", "parameters": {
         "required_approving_review_count": 1, "require_code_owner_review": true,
         "dismiss_stale_reviews_on_push": true, "require_last_push_approval": true,
         "required_review_thread_resolution": false,
         "require_extra_approval_for_unattributed_changes": true}},
       {"type": "required_status_checks", "parameters": {
         "strict_required_status_checks_policy": false,
         "required_status_checks": [{"context": "Entries", "integration_id": 15368}]}}
     ]
   }
   JSON
   gh api "repos/$R/codeowners/errors"
   ```

   The last call must give an empty list. **The review of code owners is not optional.**
   GitHub takes the file of the check from the pull request itself, so the check alone
   cannot protect the workflows, the scripts or the form. A bypass of the ruleset also
   skips the required check `Entries`, so read the result of the check before a bypass.

   Keep `require_extra_approval_for_unattributed_changes` set to `true`. A pull request
   that Copilot opens without attribution to a person then needs one approval more than
   the count above [5].
8. Members of the organization are maintainers for the check. The pull request event
   names a person `MEMBER` only when the membership is public, so the membership of each
   maintainer must be public. Each member runs this call for their own login.

   ```sh
   gh api -X PUT orgs/walkthru-earth/public_members/<login>
   ```

   After a change of a membership, a re-run of the check is not enough, since a re-run
   uses the old event. Close and reopen the pull request, or push a commit, to get a
   new event.
9. The form, see [Owner setup](cms.md#owner-setup-once). When its sign in works, set
   the variable `FORM_SIGN_IN` to `true`, and the network pages link to it. Until then
   they link to [CONTRIBUTING.md](../CONTRIBUTING.md). `FORM_GUEST` is the switch of the form without an
   account, see [cms.md](cms.md#add-a-thing-without-an-account).
10. The store Catalogs if you want them, see [store-catalogs.md](store-catalogs.md), and then the copy of the network
    Catalog, see [network-copy.md](network-copy.md#turn-it-on).
11. The way without a GitHub account if you want it, with its own App and Worker, see
    [Owner setup](guest.md#owner-setup).

In a public repository GitHub turns scheduled workflows off after 60 days with no
repository activity [6]. Open **Actions**, choose **Daily** and click **Enable
workflow**, or run `gh workflow enable daily.yml`. Look there when the date on the
network page is old.

## The bot of this registry

The bot opens the pull requests for people without a GitHub account, see [guest.md](guest.md).

- The repository variable `INTAKE_BOT_LOGIN` names it. It must be the login of a
  GitHub App made for this registry alone, as in `name[bot]`. The check stops with an error
  for `github-actions[bot]`, since every workflow here would then count as the bot.
- While the variable is not set, only maintainers can add an entry with `guest`. Any other bot is
  treated like a person. Then a maintainer has to open such a pull request, since an approval does
  not change its author.
- The bot counts only for a branch of this repository. It can add an entry with `guest` and nothing
  else. It cannot change or remove an entry.

The check looks at who **opened** a pull request and not at who pushed to it. Anyone with
write access can push to the branch of the bot. So what protects these rules is the review
of every merge and the protection of `main`, see step 7
above.

## Sources

1. <https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners>
2. <https://docs.github.com/en/rest/actions/permissions>
3. <https://docs.github.com/en/rest/deployments/environments> and
   <https://docs.github.com/en/rest/deployments/branch-policies>
4. <https://docs.github.com/en/rest/pages/pages>
5. <https://docs.github.com/en/rest/repos/rules> and
   <https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets>
6. <https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows>
