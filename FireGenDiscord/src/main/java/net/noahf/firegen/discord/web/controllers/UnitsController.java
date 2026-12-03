package net.noahf.firegen.discord.web.controllers;

import jakarta.websocket.server.PathParam;
import net.noahf.firegen.api.incidents.Incident;
import net.noahf.firegen.api.incidents.units.Unit;
import net.noahf.firegen.discord.Main;
import net.noahf.firegen.discord.config.files.ConfigUnits;
import net.noahf.firegen.discord.services.UnitsService;
import net.noahf.firegen.discord.users.FireGenUser;
import net.noahf.firegen.discord.utilities.errors.ErrorCode;
import net.noahf.firegen.discord.utilities.errors.FireGenError;
import net.noahf.firegen.discord.web.api.ApiResponse;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/units")
public class UnitsController {

    @GetMapping
    public ResponseEntity<ApiResponse<?>> getUnits() {
        return ApiResponse.ok(Main.config.get(ConfigUnits.class).get().stream().sorted().toList());
    }

    @GetMapping("/{unitStr}")
    public ResponseEntity<ApiResponse<?>> getUnit(
            @PathVariable String unitStr
    ) {
        Unit unit = Main.config.get(ConfigUnits.class).fromShorthand(unitStr);
        if (unit == null) {
            throw new FireGenError(
                    ErrorCode.DOES_NOT_EXIST,
                    "Unit does not exist: " + unitStr
            );
        }
        return ApiResponse.ok(unit);
    }

    @PatchMapping
    public ResponseEntity<ApiResponse<?>> setStatus(
            @AuthenticationPrincipal FireGenUser<?> user,
            @RequestBody UnitsService.UnitStatusRequest request,
            @RequestParam(required = false) String withIncident
    ) {
        Incident incident = null;
        if (withIncident != null) {
            incident = Main.incidents.getIncidentBy(withIncident);
        }
        return ApiResponse.ok(Main.services.units().editStatus(user, request, incident));
    }








}
