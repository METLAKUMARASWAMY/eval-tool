# Try Phase 2 with sample projects

| File | What it is | What should happen |
|---|---|---|
| `team-river.zip` | A normal project | On hold, because two others match it |
| `team-maple.zip` | Another normal project | Queued |
| `team-cedar-renamed-copy.zip` | River with new file, function and variable names | On hold, about 98% similar |
| `team-birch-exact-duplicate.zip` | The same file as River | On hold, "Same files" |
| `unsafe-path.zip` | A harmless text file whose path tries to leave its folder | Rejected during upload |

## Steps

1. Start the app with `docker compose up -d --build --wait`, open <http://localhost:8088> and sign in as Admin.
2. Choose **New hackathon**. Enter any name and problem statement.
3. On **Rubric**, choose **New version**, then **Create draft**. Add two criteria with 60 and 25 marks and fill in every field. **Activate** stays off, because the total is 85. Change 25 to 40 and activate it.
4. On **Setup**, choose **Open for uploads**.
5. On **Upload**, choose all five ZIP files together and upload them. Four are uploaded. The unsafe one is not accepted, and the page says why.
6. Upload `team-maple.zip` again, with the same team name. The page says you have to choose a version.
7. On **Setup**, choose **Close submissions**. On **Queue** you see what is still missing.
8. On **Projects**, open Maple and choose **Keep version 1**. The comparison starts by itself and takes a few seconds.
9. On **Projects**, River, Cedar and Birch are now "On hold". Maple is "Queued".
10. On **Plagiarism**, compare Cedar and River. Clear River and disqualify Cedar, each with a reason of at least 30 characters. The first decision does not change the other team. Birch stays on hold until you decide about it.

"Queued" is the last step for now. The AI judges come in Phase 3.

`python3 scripts/make-samples.py` makes the ZIP files again from `samples/src/`.
