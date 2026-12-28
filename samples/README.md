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
| `partly-copied-30.zip`, `-40`, `-50`, `-70` | | Library code mixed with other code, with new names. See below |

### Steps

1. Make a new hackathon with an active rubric (60 and 40 marks) and open it for uploads, as in part 1.
2. Upload the six `result-` files, `library-original.zip` and `partly-copied-70.zip`. Then close submissions.
3. On **Queue**, wait until it says "6 projects are ready". Choose **Start evaluation**, look at the cost, and start.
4. After about 40 seconds, look at the scores on **Projects**. Open a project to see both judges, both rounds and the reasons. Click a file name to see the quoted code.
5. On **Rubric**, make a new version and activate it. It asks for a reason, then marks all six projects again.

The `partly-copied` files share code with each other, so use only one of them in each hackathon. Compared with `library-original.zip`, they score 41.7%, 46.4%, 55.0% and 69.6%. The first two are only listed under "Similar, worth a look". The other two are put on hold. These are typical mixes. Other mixes with the same share score higher or lower, see [PROGRESS.md](../PROGRESS.md).

Put a line like `fake-judges: A=70,72 B=90,75` into the README of your own ZIP to try other scores.

## Part 3: accounts, reviews and reports

`phase4/no-source-code.zip` has only a text file, so no judge is called and a person decides.

1. On the start page, open **Accounts** and choose **New account**. Create a Reviewer and a Viewer and tick a hackathon for each. Copy each temporary password, because it is shown only once.
2. Make a hackathon as in part 2. Upload `result-1-close-scores.zip`, `result-3-still-far-apart.zip`, `result-4-no-answer.zip`, `library-original.zip`, `partly-copied-30.zip` and `phase4/no-source-code.zip`. Close submissions.
3. On **Plagiarism**, the two library projects are under "Similar, worth a look" with 41.7%. Nothing is on hold. Start the evaluation on **Queue**.
4. Sign in as the Reviewer in a private window and choose an own password. Open **Review queue** and choose **Review** for the project "Result 3 still far apart".
5. Start from Judge A. Set one mark lower and one higher than both judges, and submit without reasons. The form asks for a reason for each changed mark. Add them and submit.
6. The report opens. Download it as PDF and TXT. Then go back to the project, choose **Change the review**, and change a mark. With **Report version** you can still open the first report.
7. Sign in as the Viewer. There is no review queue, no report and no score.
8. As Admin, open the same report and choose **Team version**. The reviewer's name, the judges and the overall justification are gone.
9. On **Publish** you see what is missing. Review the other two projects. One line stays: results from test mode can never be published.

Finished examples are in `reports/`.

## Part 4: dashboard, results, calibration and audit log

Use the hackathon from part 2 or 3.

1. Open **Dashboard**. Click a number, a bar or a link under a chart. The list that opens has the same number of projects.
2. Open **Results** and choose **Leaderboard**. All scores are marked "Provisional". Sort a column, hide one with **Columns**, and choose **Export CSV**.
3. Sign in as the Viewer. The dashboard shows only counts. There are no judges, holds, costs or scores.
4. As Admin, open **Usage**. It shows what real judges would have cost.
5. On **Queue**, choose **Change budget** and enter a little more than what is used. A yellow warning appears at 80%.
6. Open **Audit log** and choose **Check the log**.

### Calibration

1. Open **Calibration** and choose **New calibration set**. Make a rubric (60 and 40 marks), open the set on **Setup**, upload all ten files from `calibration/`, and close submissions.
2. On **Runs and scores**, enter these made-up human scores and save them:

| Project | Human score | Fake judges A, B |
|---|---|---|
| Past express budget | 70 | 70, 73 |
| Past express carpool | 84 | 82, 85 |
| Past express plants | 58 | 64, 66 |
| Past express quiz | 77 | 78, 80 |
| Past express tickets | 91 | 90, 88 |
| Past flask clinic | 50 | 55, 59 |
| Past flask habits | 72 | 71, 75 |
| Past flask library | 65 | 60, 62 |
| Past flask parking | 74 | 84, 81 |
| Past flask polls | 68 | 67, 70 |

3. Choose **Start a run**. It takes about a minute. The result for the app: average distance 4.30 (met), within 5 marks 70% (**missed**, the target is 80%), average difference +3.50, so a little too generous.

## Part 5: problem statement from files

| File in `problem/` | What it is |
|---|---|
| `statement.pdf` | A task with headings, lists and a table |
| `rules.docx` | A Word file with a numbered list and a table |
| `contact.txt` | A short text with a made-up email address and phone number |
| `places.csv` | 120 rows and 9 columns, some values are empty |
| `statement-with-starter.zip` | The PDF and the Word file, a logo, a dataset and starter code |
| `team-north.zip`, `team-south.zip` | Two different projects that both contain the starter code |

### Steps

1. Choose **New hackathon** and enter a name. Drop the PDF, the Word file, the TXT and the CSV on the file area. The box fills itself, and **Preview** opens.
2. In the Preview, look at the table of `places.csv`: "Showing the first 5 of 120 rows". Open **Columns** below it. Change **Rows for the judges** to 20 and to 0. **Edit text** shows exactly what the judges get.
3. A warning names the email address and the phone number from `contact.txt`. Untick `contact.txt`. The text and the warning disappear.
4. Type something in **Edit text**, then change a tick. Now the form asks before it changes anything. Rename a picture to `photo.pdf` and add it. It is refused.
5. Remove the files and add `statement-with-starter.zip`. The logo and the dataset are listed as not used. Tick **Use as starter code**, choose **Replace the text**, confirm and create the hackathon.
6. Make a rubric (60 and 40 marks), open the hackathon, upload `team-north.zip` and `team-south.zip`, and close submissions. **Plagiarism** shows no match.
7. On **Setup**, remove the starter code. The projects are compared again and both teams go on hold. Add the ZIP again under **Problem statement**, tick **Use as starter code**, confirm and save. Both teams are released.
8. Start the evaluation on **Queue**. Then change the text on **Setup**. You see how many projects are evaluated again and the cost, and you have to give a reason.
9. Open **Problem statement** as a Viewer and as a Reviewer. Both can preview and download the documents. Only the Reviewer sees the starter code.

`python3 scripts/make-samples.py` makes the ZIP files again from `samples/src/`.
