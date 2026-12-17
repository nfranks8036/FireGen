package net.noahf.firegen.discord.web.controllers;

import net.noahf.firegen.discord.Main;
import net.noahf.firegen.discord.config.SingleObjectConfiguration;
import net.noahf.firegen.discord.config.files.ConfigMunicipality;
import net.noahf.firegen.discord.utilities.errors.ErrorCode;
import net.noahf.firegen.discord.web.api.ApiResponse;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.*;

@RestController
@RequestMapping("/api/structure")
public class StructureController {

    @GetMapping("/configs")
    public ResponseEntity<ApiResponse<?>> configs(
            @RequestParam(required = false) String file
    ) {
        List<SingleObjectConfiguration<?>> configs = Main.config.getConfigs();
        if (file == null) {
            return ApiResponse.ok(
                    configs.stream()
                            .map(SingleObjectConfiguration::getPath)
                            .map(s -> s.replace(".json", ""))
                            .toList()
            );
        }

        if (file.equalsIgnoreCase("all")) {
            return all(configs);
        }

        SingleObjectConfiguration<?> config = configs.stream()
                .filter(s ->
                        s.getPath().equalsIgnoreCase(file)
                        || s.getPath().equalsIgnoreCase(file + ".json")
                )
                .findFirst().orElse(null);

        if (config == null) {
            return ApiResponse.fail("No config exists with path '" + file + "'");
        }

        return new ApiResponse<>(HttpStatus.OK, true, config.get()).asResponseEntity(
                ResponseEntity.ok()
                        .lastModified(config.getUnixLastReloadMillis())
        );
    }

    private ResponseEntity<ApiResponse<?>> all(List<SingleObjectConfiguration<?>> configs) {
        Map<String, Object> returned = new HashMap<>();
        long soonestTime = 0L;
        for (SingleObjectConfiguration<?> config : configs) {
            if (config.getPath().contains("locations.json")) {
                continue;
            }

            if (config.getUnixLastReloadMillis() > soonestTime) {
                soonestTime = config.getUnixLastReloadMillis();
            }
            returned.put(config.getPath().replace(".json", ""), config.get());
        }
        return new ApiResponse<>(HttpStatus.OK, true, returned).asResponseEntity(
                ResponseEntity.ok()
                        .lastModified(soonestTime)
        );
    }

    @GetMapping("/municipality")
    public ResponseEntity<ApiResponse<?>> municipality() {
        return ApiResponse.ok(Main.bot.getMunicipalityFolder());
    }

    @GetMapping("/errors")
    public ResponseEntity<ApiResponse<?>> errors() {
        return ApiResponse.ok(
                Arrays.stream(ErrorCode.values())
                        .map(c -> new LinkedHashMap<>(
                                Map.of(
                                        "error", c.name(),
                                        "code", c.getCode(),
                                        "explain", c.getBriefExplanation(),
                                        "type", c.getClass().getSimpleName()
                                )
                        ))
                        .toList()
        );
    }


}
