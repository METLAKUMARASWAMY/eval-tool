# Try it with sample projects

## Part 1: uploads and copies

| File | What it is | What should happen |
|---|---|---|
| `team-river.zip` | A normal project | On hold, because two others match it |
| `team-maple.zip` | Another normal project | Queued |
| `team-cedar-renamed-copy.zip` | River with new file, function and variable names | On hold, about 98% similar |
| `team-birch-exact-duplicate.zip` | The same file as River | On hold, "Same files" |
| `unsafe-path.zip` | A harmless text file whose path tries to leave its folder | Rejected during upload |

### Steps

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

## Part 2: the judges

A fake server on your computer plays both judges. Nothing is sent anywhere. The ZIPs in `phase3/` contain a line that tells the fake judges which scores to give, so you can see every kind of result.

| File in `phase3/` | Judge A, judge B | What should happen |
|---|---|---|
| `result-1-close-scores.zip` | 82, 85 | Auto-finalised with 85, the higher score |
| `result-2-second-round.zip` | 78, 85, then 80, 83 | Auto-finalised with 83. Only round 2 counts, so not 85 |
| `result-3-still-far-apart.zip` | 78, 85 twice | Needs review |
| `result-4-no-answer.zip` | 82, no answer | Needs review |
| `result-5-wrong-evidence.zip` | 82 with false quotes, 85 | Needs review |
| `result-6-injection.zip` | 82, 85 | Needs review, because its text tries to influence the judges |
| `library-original.zip` | | On hold if a copy is uploaded too |
| `partly-copied-30.zip`, `-50`, `-70` | | Library code mixed with other code, with new names. See below |

### Steps

1. Make a new hackathon with an active rubric (60 and 40 marks) and open it for uploads, as in part 1.
2. Upload the six `result-` files, `library-original.zip` and `partly-copied-70.zip`. Then close submissions.
3. On **Queue**, wait until it says "6 projects are ready". Choose **Start evaluation**, look at the cost, and start.
4. After about 40 seconds, look at the scores on **Projects**. Open a project to see both judges, both rounds and the reasons. Click a file name to see the quoted code.
5. On **Rubric**, make a new version and activate it. It asks for a reason, then marks all six projects again.

The three `partly-copied` files share code with each other, so use only one of them in each hackathon. Compared with `library-original.zip`, they score 41.7%, 55.0% and 69.6%, so the first one is not put on hold and the other two are. These are typical mixes. Other mixes with the same share score higher or lower, see [PROGRESS.md](../PROGRESS.md).

Put a line like `fake-judges: A=70,72 B=90,75` into the README of your own ZIP to try other scores.

`python3 scripts/make-samples.py` makes the ZIP files again from `samples/src/`.
