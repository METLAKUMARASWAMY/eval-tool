"""manual reviews, reports and similar pairs"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = '0004'
down_revision = '0003'
branch_labels = None
depends_on = None

# A manual score has its own rules. "The higher of the two judges" stays only on verifications.
CHECK_REVIEW = """
CREATE FUNCTION check_manual_review() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE added numeric; marked int; wanted int; too_high int;
BEGIN
  SELECT coalesce(sum(i.mark), 0), count(*), count(*) FILTER (WHERE i.mark > c.max_marks OR c.rubric_id <> NEW.rubric_id)
    INTO added, marked, too_high
    FROM manual_review_criteria i JOIN rubric_criteria c ON c.id = i.criterion_id
    WHERE i.review_id = NEW.id;
  SELECT count(*) INTO wanted FROM rubric_criteria WHERE rubric_id = NEW.rubric_id;
  IF marked <> wanted OR too_high > 0 OR added <> NEW.final_score THEN
    RAISE EXCEPTION 'the marks of a manual review do not add up to its final score'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ck_manual_reviews_sum';
  END IF;
  RETURN NULL;
END $$
"""


def ref(name: str, target: str, nullable: bool = False) -> sa.Column:
    return sa.Column(name, sa.Uuid(), sa.ForeignKey(target), nullable=nullable)


def time(name: str, nullable: bool = False, default: str | None = None) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=nullable, server_default=sa.text(default) if default else None)


def upgrade() -> None:
    op.create_table(
        'manual_reviews',
        sa.Column('id', sa.Uuid(), primary_key=True),
        ref('submission_id', 'submissions.id'),
        ref('rubric_id', 'rubrics.id'),
        sa.Column('version', sa.Integer(), nullable=False),
        ref('reviewer_id', 'users.id'),
        sa.Column('started_from', sa.String(5), nullable=False),
        ref('run_id', 'model_runs.id', nullable=True),
        sa.Column('final_score', sa.Numeric(5, 1), nullable=False),
        sa.Column('justification', sa.Text(), nullable=False),
        time('created_at', default='now()'),
        time('superseded_at', nullable=True),
        sa.Column('superseded_why', sa.String(12), nullable=True),
        sa.CheckConstraint("(started_from IN ('A','B') AND run_id IS NOT NULL) OR (started_from = 'EMPTY' AND run_id IS NULL)", name='ck_manual_reviews_start'),
        sa.CheckConstraint('final_score BETWEEN 0 AND 100', name='ck_manual_reviews_score'),
        sa.CheckConstraint('char_length(btrim(justification)) >= 30', name='ck_manual_reviews_justification'),
        sa.CheckConstraint("(superseded_at IS NULL) = (superseded_why IS NULL) AND (superseded_why IS NULL OR superseded_why IN ('CHANGED','WITHDRAWN'))", name='ck_manual_reviews_superseded'),
        sa.UniqueConstraint('submission_id', 'version', name='uq_manual_reviews_version'),
    )
    op.create_index('uq_manual_reviews_current', 'manual_reviews', ['submission_id'], unique=True, postgresql_where=sa.text('superseded_at IS NULL'))
    op.create_index('ix_manual_reviews_rubric_id', 'manual_reviews', ['rubric_id'])

    op.create_table(
        'manual_review_criteria',
        sa.Column('id', sa.Uuid(), primary_key=True),
        ref('review_id', 'manual_reviews.id'),
        ref('criterion_id', 'rubric_criteria.id'),
        sa.Column('mark', sa.Numeric(5, 1), nullable=False),
        sa.Column('start_mark', sa.Numeric(5, 1), nullable=True),
        sa.Column('reason', sa.Text(), nullable=True),
        sa.CheckConstraint('mark BETWEEN 0 AND 100', name='ck_manual_review_criteria_mark'),
        sa.CheckConstraint("(start_mark IS NOT NULL AND mark = start_mark) OR (reason IS NOT NULL AND btrim(reason) <> '')", name='ck_manual_review_criteria_reason'),
        sa.UniqueConstraint('review_id', 'criterion_id', name='uq_manual_review_criteria_once'),
    )
    op.create_index('ix_manual_review_criteria_criterion_id', 'manual_review_criteria', ['criterion_id'])
    op.execute(CHECK_REVIEW)
    # At the end of the transaction, when the marks of all criteria are saved.
    op.execute(
        "CREATE CONSTRAINT TRIGGER manual_reviews_sum AFTER INSERT ON manual_reviews"
        " DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_manual_review()"
    )

    op.create_table(
        'review_reports',
        sa.Column('id', sa.Uuid(), primary_key=True),
        ref('review_id', 'manual_reviews.id'),
        sa.Column('content', postgresql.JSONB(), nullable=False),
        time('created_at', default='now()'),
        sa.UniqueConstraint('review_id', name='uq_review_reports_review'),
    )

    op.create_table(
        'similar_pairs',
        sa.Column('id', sa.Uuid(), primary_key=True),
        ref('check_id', 'plagiarism_checks.id'),
        ref('submission_a', 'submissions.id'),
        ref('submission_b', 'submissions.id'),
        sa.Column('similarity', sa.Numeric(4, 1), nullable=False),
        sa.Column('regions', postgresql.JSONB(), nullable=False),
        sa.CheckConstraint('submission_a < submission_b', name='ck_similar_pairs_order'),
        sa.UniqueConstraint('check_id', 'submission_a', 'submission_b', name='uq_similar_pairs_once'),
    )
    op.create_index('ix_similar_pairs_submission_a', 'similar_pairs', ['submission_a'])
    op.create_index('ix_similar_pairs_submission_b', 'similar_pairs', ['submission_b'])

    # The app can add reviews and mark them as replaced. It can never change or delete one.
    op.execute("GRANT SELECT, INSERT ON manual_reviews, manual_review_criteria, review_reports, similar_pairs TO calibo_app")
    op.execute("GRANT UPDATE (superseded_at, superseded_why) ON manual_reviews TO calibo_app")


def downgrade() -> None:
    for table in ('similar_pairs', 'review_reports', 'manual_review_criteria', 'manual_reviews'):
        op.drop_table(table)
    op.execute('DROP FUNCTION check_manual_review()')
