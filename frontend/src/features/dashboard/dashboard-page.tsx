import { Loaded } from "@/components/ui/loaded";
import { DashboardView } from "@/features/dashboard/dashboard-view";
import { NextStep } from "@/features/dashboard/next-step";
import type { DashboardData } from "@/features/dashboard/types";
import { useHackathonData } from "@/features/hackathon/data";
import { query } from "@/features/results/filters";
import { usePage } from "@/routes";

export default function DashboardPage() {
  const { me, hackathon } = usePage();
  const dashboard = useHackathonData<DashboardData>(hackathon.id, "/dashboard", { refetchInterval: 5000 });
  return (
    <Loaded query={dashboard} label="Loading the dashboard" page>
      {(data) => (
        <DashboardView hackathon={hackathon.name} data={data}
          resultsHref={(filters) => { const text = query(filters); return `../results${text && `?${text}`}`; }}
          reviewHref={data.next_review && hackathon.status === "CLOSED" ? `../reviews/${data.next_review}` : undefined}
          queueHref={me.role === "ADMIN" ? "../queue" : undefined}
          next={me.role === "ADMIN" && !hackathon.is_calibration ? <NextStep id={hackathon.id} /> : undefined} />
      )}
    </Loaded>
  );
}
