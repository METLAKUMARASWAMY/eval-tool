"""judges and results"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = '0003'
down_revision = '0002'
branch_labels = None
depends_on = None

KINDS = "'STARTER','PACK','CHECK'"


def ref(name: str, target: str, nullable: bool = False) -> sa.Column:
    return sa.Column(name, sa.Uuid(), sa.ForeignKey(target), nullable=nullable)


def time(name: str, nullable: bool = False, default: str | None = None) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=nullable, server_default=sa.text(default) if default else None)


def upgrade() -> None:
    op.add_column('hackathons', time('evaluation_started_at', nullable=True))
    op.add_column('hackathons', sa.Column('evaluation_setup', postgresql.JSONB(none_as_null=True), nullable=True))
    op.add_column('hackathons', sa.Column('evaluation_paused', sa.String(24), nullable=True))
    op.add_column('hackathons', sa.Column('max_budget_usd', sa.Numeric(10, 2), nullable=True))
    op.add_column('jobs', sa.Column('round', sa.SmallInteger(), nullable=True))
    op.drop_constraint('ck_jobs_kind', 'jobs')
    op.create_check_constraint('ck_jobs_kind', 'jobs', f"kind IN ({KINDS},'EVALUATE','VERIFY')")

    op.create_table(
        'model_runs',
        sa.Column('id', sa.Uuid(), primary_key=True),
        ref('submission_id', 'submissions.id'),
        ref('rubric_id', 'rubrics.id'),
        sa.Column('round', sa.SmallInteger(), nullable=False),
        sa.Column('judge', sa.String(1), nullable=False),
        sa.Column('model', sa.String(200), nullable=False),
        sa.Column('mode', sa.String(8), nullable=False),
        sa.Column('status', sa.String(16), nullable=False),
        sa.Column('problem', sa.Text(), nullable=True),
        sa.Column('total', sa.Numeric(5, 1), nullable=True),
        sa.Column('overall_feedback', sa.Text(), nullable=True),
        sa.Column('confidence', sa.Numeric(4, 3), nullable=True),
        sa.Column('evidence_valid', sa.Integer(), nullable=False),
        sa.Column('evidence_total', sa.Integer(), nullable=False),
        time('started_at'),
        time('finished_at'),
        time('superseded_at', nullable=True),
        sa.CheckConstraint("judge IN ('A','B')", name='ck_model_runs_judge'),
        sa.CheckConstraint('round IN (1,2)', name='ck_model_runs_round'),
        sa.CheckConstraint("status IN ('OK','MODEL_FAILED','INVALID_OUTPUT')", name='ck_model_runs_status'),
        sa.CheckConstraint("(status = 'OK') = (total IS NOT NULL) AND total BETWEEN 0 AND 100", name='ck_model_runs_total'),
    )
    op.create_index('ix_model_runs_rubric_id', 'model_runs', ['rubric_id'])
    op.create_index('uq_model_runs_current', 'model_runs', ['submission_id', 'round', 'judge'], unique=True, postgresql_where=sa.text('superseded_at IS NULL'))

    op.create_table(
        'criterion_scores',
        sa.Column('id', sa.Uuid(), primary_key=True),
        ref('run_id', 'model_runs.id'),
        ref('criterion_id', 'rubric_criteria.id'),
        sa.Column('score', sa.Numeric(5, 1), nullable=False),
        sa.Column('strengths', postgresql.JSONB(), nullable=False),
        sa.Column('deductions', postgresql.JSONB(), nullable=False),
        sa.CheckConstraint('score BETWEEN 0 AND 100', name='ck_criterion_scores_score'),
        sa.UniqueConstraint('run_id', 'criterion_id', name='uq_criterion_scores_once'),
    )
    op.create_index('ix_criterion_scores_criterion_id', 'criterion_scores', ['criterion_id'])

    op.create_table(
        'verifications',
        sa.Column('id', sa.Uuid(), primary_key=True),
        ref('submission_id', 'submissions.id'),
        ref('rubric_id', 'rubrics.id'),
        sa.Column('round', sa.SmallInteger(), nullable=False),
        ref('run_a', 'model_runs.id'),
        ref('run_b', 'model_runs.id'),
        sa.Column('total_a', sa.Numeric(5, 1), nullable=True),
        sa.Column('total_b', sa.Numeric(5, 1), nullable=True),
        sa.Column('gap', sa.Numeric(5, 1), nullable=True),
        sa.Column('outcome', sa.String(8), nullable=False),
        sa.Column('reasons', postgresql.ARRAY(sa.String(32)), nullable=False),
        sa.Column('final_score', sa.Numeric(5, 1), nullable=True),
        time('created_at', default='now()'),
        time('superseded_at', nullable=True),
        sa.CheckConstraint('round IN (1,2)', name='ck_verifications_round'),
        sa.CheckConstraint("outcome IN ('FINAL','ROUND_2','REVIEW')", name='ck_verifications_outcome'),
        sa.CheckConstraint(
            "(outcome = 'FINAL' AND final_score IS NOT NULL AND gap IS NOT NULL AND gap <= 5"
            " AND final_score = GREATEST(total_a, total_b) AND cardinality(reasons) = 0)"
            " OR (outcome <> 'FINAL' AND final_score IS NULL)",
            name='ck_verifications_score',
        ),
        sa.CheckConstraint("outcome <> 'ROUND_2' OR round = 1", name='ck_verifications_two_rounds'),
    )
    op.create_index('ix_verifications_rubric_id', 'verifications', ['rubric_id'])
    op.create_index('uq_verifications_current', 'verifications', ['submission_id', 'round'], unique=True, postgresql_where=sa.text('superseded_at IS NULL'))

    op.create_table(
        'llm_usage',
        sa.Column('id', sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        time('at', default='clock_timestamp()'),
        ref('hackathon_id', 'hackathons.id'),
        ref('submission_id', 'submissions.id'),
        sa.Column('round', sa.SmallInteger(), nullable=False),
        sa.Column('judge', sa.String(1), nullable=False),
        sa.Column('attempt', sa.SmallInteger(), nullable=False),
        sa.Column('model', sa.String(200), nullable=False),
        sa.Column('mode', sa.String(8), nullable=False),
        sa.Column('result', sa.String(32), nullable=False),
        sa.Column('input_tokens', sa.Integer(), nullable=False),
        sa.Column('output_tokens', sa.Integer(), nullable=False),
        sa.Column('milliseconds', sa.Integer(), nullable=False),
        sa.Column('cost_usd', sa.Numeric(12, 6), nullable=False),
    )
    op.create_index('ix_llm_usage_limits', 'llm_usage', ['judge', 'at'])
    op.create_index('ix_llm_usage_hackathon', 'llm_usage', ['hackathon_id'])
    op.create_index('ix_llm_usage_submission_id', 'llm_usage', ['submission_id'])

    # The app can add results and mark them as superseded. It can never change or delete a mark.
    op.execute("GRANT SELECT, INSERT ON model_runs, criterion_scores, verifications, llm_usage TO calibo_app")
    op.execute("GRANT UPDATE (superseded_at) ON model_runs, verifications TO calibo_app")


def downgrade() -> None:
    for table in ('llm_usage', 'verifications', 'criterion_scores', 'model_runs'):
        op.drop_table(table)
    op.drop_constraint('ck_jobs_kind', 'jobs')
    op.execute("DELETE FROM job_events WHERE job_id IN (SELECT id FROM jobs WHERE kind IN ('EVALUATE','VERIFY'))")
    op.execute("DELETE FROM jobs WHERE kind IN ('EVALUATE','VERIFY')")
    op.create_check_constraint('ck_jobs_kind', 'jobs', f"kind IN ({KINDS})")
    op.drop_column('jobs', 'round')
    for column in ('max_budget_usd', 'evaluation_paused', 'evaluation_setup', 'evaluation_started_at'):
        op.drop_column('hackathons', column)
