package net.noahf.firegen.discord.web.controllers;

import net.noahf.firegen.api.incidents.Incident;
import net.noahf.firegen.api.incidents.status.IncidentStatus;
import net.noahf.firegen.discord.Main;
import net.noahf.firegen.discord.actions.registered.ChangeStatus;
import net.noahf.firegen.discord.services.IncidentLocationService;
import net.noahf.firegen.discord.services.IncidentService;
import net.noahf.firegen.discord.users.FireGenUser;
import net.noahf.firegen.discord.utilities.IntList;
import net.noahf.firegen.discord.utilities.Log;
import net.noahf.firegen.discord.web.api.ApiRateLimit;
import net.noahf.firegen.discord.web.api.ApiResponse;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/incidents")
public class IncidentController {

    @GetMapping
    public ResponseEntity<ApiResponse<?>> getIncidents(
            @RequestParam(required = false, name = "status") String byStatus,
            @RequestParam(required = false, name = "notStatus") String byNotStatus,
            @RequestParam(required = false) Boolean active,
            @RequestParam(required = false, name = "id") String byId,
            @RequestParam(defaultValue = "0", name = "since") String sinceWhen
    ) {
        List<Incident> incidents = new ArrayList<>(Main.incidents.getIncidents());

        if (active != null) {
            incidents = incidents.stream()
                    .filter(i -> i.getStatus().isInProgress() == active)
                    .toList();
        }

        if (IntList.isLong(sinceWhen)) {
            long since = Long.parseLong(sinceWhen);

            incidents = incidents.stream()
                    .filter(i -> since - i.getUnixLastUpdated() <= 0)
                    .toList();
        }

        if (byStatus != null) {
            try {
                List<IncidentStatus> statuses = new ArrayList<>(
                        Arrays.stream(byStatus.replaceAll("\\s+", "").split(","))
                                .map(IncidentStatus::valueOf)
                                .toList()
                );

                incidents = incidents.stream().filter(i -> statuses.contains(i.getStatus())).toList();
            } catch (IllegalArgumentException a) {
                return ApiResponse.fail("Not a valid status: " + byStatus);
            }
        } else if (byNotStatus != null) {
            try {
                IncidentStatus status = IncidentStatus.valueOf(byNotStatus);

                incidents = incidents.stream().filter(i -> i.getStatus() != status).toList();
            } catch (IllegalArgumentException a) {
                return ApiResponse.fail("Not a valid status: " + byNotStatus);
            }
        }

        if (byId != null) {
            incidents = incidents.stream().filter(i -> i.getFormattedId().equalsIgnoreCase(byId)).toList();
        }

        return ApiResponse.ok(incidents);
    }

    @GetMapping("/{id}")
    public ResponseEntity<ApiResponse<?>> getIncident(@PathVariable String id) {
        Incident incident = Main.incidents.getIncidentBy(id);
        if (incident == null) {
            return ApiResponse.fail("No incident exist with ID '" + id + "'");
        }
        return ApiResponse.ok(incident);
    }

    @PatchMapping("/{id}")
    public ResponseEntity<ApiResponse<?>> editIncident(
            @PathVariable String id,
            @RequestBody IncidentService.IncidentEditRequest request,
            @AuthenticationPrincipal FireGenUser<?> user
    ) {
        Incident incident = Main.incidents.getIncidentBy(id);
        if (incident == null) {
            return ApiResponse.fail("No incident exist with ID '" + id + "'");
        }
        return ApiResponse.ofService(
                Main.services.incidents().editIncident(user, incident, request)
        );
    }

    @PatchMapping("/{id}/location")
    public ResponseEntity<ApiResponse<?>> setLocation(
            @PathVariable String id,
            @RequestBody IncidentLocationService.IncidentLocationUpdate request,
            @AuthenticationPrincipal FireGenUser<?> user) {
        Incident incident = Main.incidents.getIncidentBy(id);
        if (incident == null) {
            return ApiResponse.fail("No incident exist with ID '" + id + "'");
        }
        return ApiResponse.ofService(
                Main.services.incidentLocation().editLocation(user, incident, request)
        );
    }

    @PatchMapping("/{id}/cross-streets")
    public ResponseEntity<ApiResponse<?>> setLocation(
            @PathVariable String id,
            @RequestBody List<String> request,
            @AuthenticationPrincipal FireGenUser<?> user) {
        Incident incident = Main.incidents.getIncidentBy(id);
        if (incident == null) {
            return ApiResponse.fail("No incident exist with ID '" + id + "'");
        }
        return ApiResponse.ofService(
                Main.services.incidentLocation().editCrossStreets(user, incident, request)
        );
    }

    @PatchMapping("/{id}/status")
    public ResponseEntity<ApiResponse<?>> toggleStatus(@PathVariable String id, @AuthenticationPrincipal FireGenUser<?> user) {
        Incident incident = Main.incidents.getIncidentBy(id);
        if (incident == null) {
            return ApiResponse.fail("No incident exist with ID '" + id + "'");
        }
        Main.actions.getAction(ChangeStatus.class).onSubmit(incident, user, null);
        return ApiResponse.ok(Map.of(
                "newStatus", incident.getStatus().name(),
                "isInProgress", incident.getStatus().isInProgress(),
                "incident", incident.getFormattedId()
        ));
    }

    @PostMapping("/create")
    @ApiRateLimit(capacity = 2, refill = 2)
    public ResponseEntity<ApiResponse<?>> createIncident(
            @RequestBody IncidentService.IncidentCreateRequest request,
            @AuthenticationPrincipal FireGenUser<?> user
    ) {
        return ApiResponse.ofService(
                Main.services.incidents().createIncident(user, request)
        );
    }


}
