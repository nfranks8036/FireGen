package net.noahf.firegen.discord.web.security;

import lombok.AllArgsConstructor;
import net.noahf.firegen.discord.users.FireGenUser;
import net.noahf.firegen.discord.utilities.errors.ErrorCode;
import net.noahf.firegen.discord.utilities.errors.FireGenError;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/auth")
@AllArgsConstructor
public class AuthenticationController {

    private final AuthenticationService authService;
    private final JwtService jwtService;

    @PostMapping("/login")
    public LoginResponse login(@RequestBody LoginRequest request) {
        Authentication authentication = authService.authenticate(
                request.username(), request.password()
        );
        if (!(authentication.getPrincipal() instanceof FireGenUser<?> user)) {
            throw new FireGenError(ErrorCode.EXPECTED_OUTPUT, "Authentication principal not of instance FireGenUser");
        }

        String token = jwtService.generateToken(authentication);
        user.setToken(token);

        return new LoginResponse(token, "Bearer");
    }

}
