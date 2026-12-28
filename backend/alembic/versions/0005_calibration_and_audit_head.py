"""calibration, and a head entry that shows when the newest audit entries are missing"""

import sqlalchemy as sa
from alembic import op

revision = '0005'
down_revision = '0004'
branch_labels = None
depends_on = None

# The hash chain finds a changed entry and a gap. It cannot see that the last entries are gone.
# This row knows how many entries there are and what the last one is. The app can only read it.
HEAD = """
CREATE FUNCTION audit_log_head() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public.audit_head SET entries = entries + 1, last_id = NEW.id, last_hash = NEW.row_hash;
  RETURN NULL;
END $$
"""


def ref(name: str, target: str) -> sa.Column:
    return sa.Column(name, sa.Uuid(), sa.ForeignKey(target), nullable=False)


def time(name: str, nullable: bool = False, default: str | None = None) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=nullable, server_default=sa.text(default) if default else None)


def upgrade() -> None:
    op.create_table(
        'audit_head',
        sa.Column('id', sa.SmallInteger(), primary_key=True, autoincrement=False),
        sa.Column('entries', sa.BigInteger(), nullable=False),
        sa.Column('last_id', sa.BigInteger(), nullable=True),
        sa.Column('last_hash', sa.String(64), nullable=True),
        sa.CheckConstraint('id = 1', name='ck_audit_head_one_row'),
    )
    op.execute("""
        INSERT INTO audit_head SELECT 1, (SELECT count(*) FROM audit_log),
          (SELECT max(id) FROM audit_log), (SELECT row_hash FROM audit_log ORDER BY id DESC LIMIT 1)
    """)
    op.execute(HEAD)
    op.execute('REVOKE ALL ON FUNCTION audit_log_head() FROM PUBLIC')
    op.execute('CREATE TRIGGER audit_log_head AFTER INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_log_head()')

    # A calibration set goes through the same steps as a hackathon, but has no results or members.
    op.add_column('hackathons', sa.Column('is_calibration', sa.Boolean(), nullable=False, server_default=sa.text('false')))
    op.create_check_constraint('ck_hackathons_calibration', 'hackathons', "NOT (is_calibration AND status = 'PUBLISHED')")

    op.create_table(
        'gold_samples',
        sa.Column('submission_id', sa.Uuid(), sa.ForeignKey('submissions.id'), primary_key=True),
        sa.Column('human_score', sa.Numeric(5, 1), nullable=False),
        ref('entered_by', 'users.id'),
        time('entered_at', default='now()'),
        sa.CheckConstraint('human_score BETWEEN 0 AND 100', name='ck_gold_samples_score'),
    )
    op.create_table(
        'calibration_runs',
        sa.Column('id', sa.Uuid(), primary_key=True),
        ref('hackathon_id', 'hackathons.id'),
        sa.Column('number', sa.Integer(), nullable=False),
        ref('rubric_id', 'rubrics.id'),
        sa.Column('mode', sa.String(8), nullable=False),
        sa.Column('judge_a', sa.String(200), nullable=False),
        sa.Column('judge_b', sa.String(200), nullable=False),
        sa.Column('projects', sa.Integer(), nullable=False),
        sa.Column('repeat', sa.SmallInteger(), nullable=False),
        sa.Column('state', sa.String(8), nullable=False),
        ref('started_by', 'users.id'),
        time('started_at', default='now()'),
        time('finished_at', nullable=True),
        sa.CheckConstraint("state IN ('RUNNING','DONE','STOPPED')", name='ck_calibration_runs_state'),
        sa.CheckConstraint('repeat BETWEEN 1 AND 3', name='ck_calibration_runs_repeat'),
        sa.CheckConstraint('projects >= 10', name='ck_calibration_runs_projects'),
        sa.UniqueConstraint('hackathon_id', 'number', name='uq_calibration_runs_number'),
    )
    op.create_index('uq_calibration_runs_running', 'calibration_runs', ['hackathon_id'], unique=True, postgresql_where=sa.text("state = 'RUNNING'"))
    op.create_index('ix_calibration_runs_rubric_id', 'calibration_runs', ['rubric_id'])
    op.create_table(
        'calibration_results',
        sa.Column('id', sa.Uuid(), primary_key=True),
        ref('run_id', 'calibration_runs.id'),
        ref('submission_id', 'submissions.id'),
        sa.Column('repeat', sa.SmallInteger(), nullable=False),
        sa.Column('human_score', sa.Numeric(5, 1), nullable=False),
        sa.Column('total_a', sa.Numeric(5, 1), nullable=True),
        sa.Column('total_b', sa.Numeric(5, 1), nullable=True),
        sa.Column('final_score', sa.Numeric(5, 1), nullable=True),
        sa.Column('reasons', sa.ARRAY(sa.String(32)), nullable=False),
        sa.CheckConstraint('final_score IS NULL OR final_score = GREATEST(total_a, total_b)', name='ck_calibration_results_final'),
        sa.UniqueConstraint('run_id', 'submission_id', 'repeat', name='uq_calibration_results_once'),
    )
    op.create_index('ix_calibration_results_submission_id', 'calibration_results', ['submission_id'])

    op.execute('GRANT SELECT ON audit_head TO calibo_app')
    # Results of a calibration can never be changed or deleted, also when they miss a target.
    op.execute('GRANT SELECT, INSERT ON gold_samples, calibration_runs, calibration_results TO calibo_app')
    op.execute('GRANT UPDATE (human_score, entered_by, entered_at) ON gold_samples TO calibo_app')
    op.execute('GRANT UPDATE (repeat, state, finished_at) ON calibration_runs TO calibo_app')


def downgrade() -> None:
    for table in ('calibration_results', 'calibration_runs', 'gold_samples'):
        op.drop_table(table)
    op.drop_constraint('ck_hackathons_calibration', 'hackathons')
    op.drop_column('hackathons', 'is_calibration')
    op.execute('DROP TRIGGER audit_log_head ON audit_log')
    op.execute('DROP FUNCTION audit_log_head()')
    op.drop_table('audit_head')
